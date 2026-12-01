// Next.js 的 `import 'server-only'` 是构建期标记(客户端 bundle 引到就报错);
// 在 Cloud Run 服务进程里它没有语义 —— 空模块即可。
export {};
