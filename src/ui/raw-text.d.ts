// Vite 的 ?raw 导入：把文件原文当作字符串。许可全文用它在构建时打进游戏（credits-text.ts）。
declare module '*.md?raw' {
  const text: string;
  export default text;
}
