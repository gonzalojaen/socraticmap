"use client";

// Firebase's web config is intentionally public. Access control lives in
// Firebase Authentication + Firestore Security Rules, not in these values.
// @ts-ignore -- dependency is installed by `npm install` in the delivered project.
import { getApp, getApps, initializeApp } from "firebase/app";
// @ts-ignore
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
} from "firebase/auth";
// @ts-ignore
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
} from "firebase/firestore";
import type { LearnerProfile, SessionState } from "./types";
import type { StudyPlanState } from "./study-plan";
import type { QuizAttempt, QuizSet, SavedQuiz } from "./quizzes";
import { knowledgeMapDelta, mergeQuizIntoKnowledgeMap, mergeSessionIntoKnowledgeMap, mergeStudyPlanIntoKnowledgeMap, normalizeGlobalKnowledgeMap, type GlobalKnowledgeMapState, type KnowledgeMapDelta } from "./global-knowledge";

export type CloudChat = {
  id: string;
  title: string;
  session: SessionState;
  signature: string;
  updatedAt: string;
  pinned?: boolean;
};

export type SignedInUser = {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
};

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "",
};

export const firebaseConfigured = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);

let cachedServices: { auth: any; db: any } | null = null;

function services() {
  if (!firebaseConfigured) throw new Error("Firebase is not configured yet.");
  if (cachedServices) return cachedServices;
  const app = getApps().length ? getApp() : initializeApp(config);
  const auth = getAuth(app);
  let db;
  try {
    db = initializeFirestore(app, { ignoreUndefinedProperties: true });
  } catch {
    // During Next.js hot reload the Firebase app may already own a Firestore instance.
    db = getFirestore(app);
  }
  cachedServices = { auth, db };
  return cachedServices;
}

function publicUser(user: any): SignedInUser | null {
  if (!user) return null;
  return {
    uid: String(user.uid),
    displayName: String(user.displayName || ""),
    email: String(user.email || ""),
    photoURL: String(user.photoURL || ""),
  };
}

export function subscribeToAuth(callback: (user: SignedInUser | null) => void) {
  if (!firebaseConfigured) {
    callback(null);
    return () => undefined;
  }
  const { auth } = services();
  void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
  return onAuthStateChanged(auth, (user: any) => callback(publicUser(user)));
}

export async function signInWithGoogle() {
  const { auth } = services();
  await setPersistence(auth, browserLocalPersistence);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const result = await signInWithPopup(auth, provider);
  return publicUser(result.user);
}

export async function signOutFirebase() {
  if (!firebaseConfigured) return;
  const { auth } = services();
  await signOut(auth);
}

function chatsCollection(uid: string) {
  return collection(services().db, "users", uid, "chats");
}

export async function loadCloudChats(uid: string): Promise<CloudChat[]> {
  const snapshot = await getDocs(query(chatsCollection(uid), orderBy("updatedAt", "desc"), limit(40)));
  return snapshot.docs.map((item: any) => {
    const data = item.data();
    return {
      id: item.id,
      title: String(data.title || "SocraticMap"),
      session: data.session as SessionState,
      signature: String(data.signature || ""),
      updatedAt: String(data.updatedAt || data.session?.updatedAt || new Date(0).toISOString()),
      pinned: Boolean(data.pinned),
    };
  }).filter((item: CloudChat) => Boolean(item.session && item.signature));
}

export async function saveCloudChat(uid: string, chat: CloudChat) {
  await setDoc(doc(services().db, "users", uid, "chats", chat.id), {
    userId: uid,
    title: chat.title,
    session: chat.session,
    signature: chat.signature,
    updatedAt: chat.updatedAt,
    pinned: Boolean(chat.pinned),
    schemaVersion: 1,
  });
}

export async function deleteCloudChat(uid: string, chatId: string) {
  await deleteDoc(doc(services().db, "users", uid, "chats", chatId));
}

export async function loadCloudProfile(uid: string): Promise<LearnerProfile | null> {
  const snapshot = await getDoc(doc(services().db, "users", uid, "profile", "main"));
  if (!snapshot.exists()) return null;
  return (snapshot.data().profile || null) as LearnerProfile | null;
}

export async function saveCloudProfile(uid: string, profile: LearnerProfile) {
  await setDoc(doc(services().db, "users", uid, "profile", "main"), {
    userId: uid,
    profile,
    updatedAt: new Date().toISOString(),
    schemaVersion: 1,
  });
}


export async function loadCloudStudyPlan(uid: string): Promise<StudyPlanState | null> {
  const snapshot = await getDoc(doc(services().db, "users", uid, "studyPlan", "main"));
  if (!snapshot.exists()) return null;
  return (snapshot.data().plan || null) as StudyPlanState | null;
}

export async function saveCloudStudyPlan(uid: string, plan: StudyPlanState) {
  await setDoc(doc(services().db, "users", uid, "studyPlan", "main"), {
    userId: uid,
    plan,
    updatedAt: new Date().toISOString(),
    schemaVersion: 1,
  });
}


function quizzesCollection(uid: string) {
  return collection(services().db, "users", uid, "quizzes");
}

export async function loadCloudQuizzes(uid: string): Promise<SavedQuiz[]> {
  const snapshot = await getDocs(query(quizzesCollection(uid), orderBy("updatedAt", "desc"), limit(30)));
  return snapshot.docs.map((item: any) => {
    const data = item.data();
    return {
      id: item.id,
      quiz: data.quiz,
      attempt: data.attempt || null,
      updatedAt: String(data.updatedAt || data.quiz?.createdAt || new Date(0).toISOString()),
    } as SavedQuiz;
  }).filter((item: SavedQuiz) => Boolean(item.quiz?.items?.length));
}

export async function saveCloudQuiz(uid: string, record: SavedQuiz) {
  await setDoc(doc(services().db, "users", uid, "quizzes", record.id), {
    userId: uid,
    quiz: record.quiz,
    attempt: record.attempt || null,
    updatedAt: record.updatedAt,
    schemaVersion: 1,
  });
}

export async function deleteCloudQuiz(uid: string, quizId: string) {
  await deleteDoc(doc(services().db, "users", uid, "quizzes", quizId));
}


export async function loadCloudKnowledgeMap(uid: string): Promise<GlobalKnowledgeMapState | null> {
  const snapshot = await getDoc(doc(services().db, "users", uid, "knowledgeMap", "main"));
  if (!snapshot.exists()) return null;
  return normalizeGlobalKnowledgeMap(snapshot.data().map || null);
}

export async function saveCloudKnowledgeMap(uid: string, map: GlobalKnowledgeMapState) {
  await setDoc(doc(services().db, "users", uid, "knowledgeMap", "main"), {
    userId: uid,
    map: normalizeGlobalKnowledgeMap(map),
    updatedAt: map.updatedAt || new Date().toISOString(),
    schemaVersion: 1,
  });
}

export async function mergeCloudKnowledgeSession(uid: string, session: SessionState): Promise<KnowledgeMapDelta> {
  const ref = doc(services().db, "users", uid, "knowledgeMap", "main");
  return runTransaction(services().db, async (transaction: any) => {
    const snapshot = await transaction.get(ref);
    const current = snapshot.exists() ? normalizeGlobalKnowledgeMap(snapshot.data().map || null) : null;
    const map = mergeSessionIntoKnowledgeMap(current, session);
    const delta = knowledgeMapDelta(current, map, "session");
    transaction.set(ref, { userId: uid, map, updatedAt: map.updatedAt, schemaVersion: 1 });
    return delta;
  });
}

export async function mergeCloudKnowledgeQuiz(uid: string, quiz: QuizSet, attempt?: QuizAttempt | null): Promise<KnowledgeMapDelta> {
  const ref = doc(services().db, "users", uid, "knowledgeMap", "main");
  return runTransaction(services().db, async (transaction: any) => {
    const snapshot = await transaction.get(ref);
    const current = snapshot.exists() ? normalizeGlobalKnowledgeMap(snapshot.data().map || null) : null;
    const map = mergeQuizIntoKnowledgeMap(current, quiz, attempt);
    const delta = knowledgeMapDelta(current, map, attempt ? "practice-completed" : "practice-generated");
    transaction.set(ref, { userId: uid, map, updatedAt: map.updatedAt, schemaVersion: 1 });
    return delta;
  });
}

export async function mergeCloudKnowledgeStudyPlan(uid: string, plan: StudyPlanState) {
  const ref = doc(services().db, "users", uid, "knowledgeMap", "main");
  await runTransaction(services().db, async (transaction: any) => {
    const snapshot = await transaction.get(ref);
    const current = snapshot.exists() ? normalizeGlobalKnowledgeMap(snapshot.data().map || null) : null;
    const map = mergeStudyPlanIntoKnowledgeMap(current, plan);
    transaction.set(ref, { userId: uid, map, updatedAt: map.updatedAt, schemaVersion: 1 });
  });
}

export async function removeCloudKnowledgeSession(_uid: string, _sessionId: string) {
  // Intentionally retained as a compatibility no-op. Knowledge Map memory is
  // durable even when a chat transcript is deleted.
}
