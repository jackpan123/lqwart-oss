/**
 * `server-only` 的测试替身。
 *
 * 真包的整个作用是**构建期**的:它在 client 图里解析成一个会报错的入口,
 * 从而把「服务端模块被误 import 进 client 组件」变成一次构建失败,而不是
 * 一个把 drizzle 与数据库连接串打进浏览器 bundle 的运行时事故。
 *
 * vitest 跑在 node 上、没有那套 client/server 条件导出,于是解析不到它
 * ——`Cannot find package 'server-only'`。此前的绕法是把 import 从模块里
 * 删掉,那等于为了能测而把生产的保护拆了。这个空 stub 让两边都成立:
 * 生产构建仍然被真包挡着,测试里它什么也不做。
 */
export {};
