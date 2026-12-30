// simple-mind-map 的插件/解析子路径无随包类型声明，这里补 shim（与 lunar-javascript.d.ts 同法）。
declare module 'simple-mind-map/src/plugins/*.js' {
  const plugin: unknown;
  export default plugin;
}
declare module 'simple-mind-map/src/parse/markdown.js' {
  const markdown: {
    transformToMarkdown: (root: any) => string;
    transformMarkdownTo: (md: string) => any;
  };
  export default markdown;
}
declare module 'simple-mind-map/dist/simpleMindMap.esm.css';
