# LUCKYCHAIN PLAN B

独立的 OWNER 手动开奖测试版本。此仓库与原项目分离，不修改原项目。

## 当前实现
- 复用原有 Next.js 前端页面和视觉资产（前端文字与配置文件已复制）。
- 新建独立 Node.js API，提供健康检查、品牌设置、开奖草稿、链上交易确认及开奖记录读取。
- 后台入口：`/plan-b-admin`。品牌名称默认 `LUCKYCHAIN`，可在后台修改。
- OWNER 填写期数、六个平码和一个特码；API 与合约均校验号码范围和重复号码。
- 钱包在浏览器端签名，服务端不保存私钥。
- BNB 测试网合约 `contracts/ManualDrawPublisher.sol` 保存品牌名、期数、六个平码、特码、中文描述和发布时间戳；不把开奖模式或发布者钱包地址作为自定义记录字段或事件字段。
- `/results` 从 PLAN B API 读取记录，并提供测试网交易查询入口。

## 本地启动
```bash
npm install
npm run dev
```
Web 默认运行于 `http://localhost:3000`，API 默认运行于 `http://localhost:4000`。

## 前端环境变量
复制 `apps/web/.env.local.example` 为 `apps/web/.env.local`，设置 `NEXT_PUBLIC_PLAN_B_API_URL` 和部署后的 `NEXT_PUBLIC_PLAN_B_CONTRACT_ADDRESS`。如需使用 AppKit 钱包连接组件，再配置 `NEXT_PUBLIC_PROJECT_ID`。

## 测试
```bash
node --check apps/api/src/server.mjs
npm test -w @luckychain/plan-b-api
npm run build
```

## 重要说明
目前 API 使用轻量 JSON 文件保存测试数据，适合单实例且挂载持久化磁盘的测试服务；尚未部署，也未完成合约编译、部署和端到端链上验证。不能视为正式生产系统。普通 EVM 交易的 `from` 地址仍然会在链上交易元数据中公开，即使自定义合约记录和事件不包含发布者地址字段。
