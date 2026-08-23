import { describe, expect, it } from "vitest";
import { contextSchema, guardSchema, turnSchema } from "@/lib/groq";

function checkStrictObjects(schema: any, path = "$") {
  if (!schema || typeof schema !== "object") return;
  if (schema.type === "object") {
    expect(schema.additionalProperties, `${path} must disallow extra properties`).toBe(false);
    const keys = Object.keys(schema.properties ?? {});
    expect([...(schema.required ?? [])].sort(), `${path} must require every property`).toEqual(keys.sort());
    for (const key of keys) checkStrictObjects(schema.properties[key], `${path}.${key}`);
  }
  if (schema.items) checkStrictObjects(schema.items, `${path}[]`);
  for (const branch of schema.anyOf ?? []) checkStrictObjects(branch, `${path}.anyOf`);
  for (const branch of schema.oneOf ?? []) checkStrictObjects(branch, `${path}.oneOf`);
}

describe("Groq structured-output schemas", () => {
  it("uses strict object schemas for context detection", () => {
    checkStrictObjects(contextSchema);
  });

  it("uses strict object schemas for tutor turns", () => {
    checkStrictObjects(turnSchema);
  });

  it("uses strict object schemas for leakage guard", () => {
    checkStrictObjects(guardSchema);
  });
});
