declare module "katex" {
  type RenderOptions = {
    displayMode?: boolean;
    throwOnError?: boolean;
    strict?: boolean | string | ((errorCode: string, errorMsg: string, token?: unknown) => boolean | string);
    trust?: boolean | ((context: unknown) => boolean);
    output?: "html" | "mathml" | "htmlAndMathml";
  };

  const katex: {
    renderToString(math: string, options?: RenderOptions): string;
  };

  export default katex;
}
