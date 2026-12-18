# 交易复盘 · 手机独立版（Android APK）

不依赖电脑的安卓 App：交易记录、复盘笔记、统计分析和仓位计算全部在手机上运行；Bitget / Gate 同步由 App 直接调用交易所接口，不再需要本机的 NestJS 服务。

> 电脑版项目在上一级目录（`app_4jue18pxg5suc`），与本目录完全独立，互不影响。

## 功能

- 交易看板、交易记录、新增/编辑/交易详情、复盘分析、仓位计算（与电脑版一致）
- Bitget 同步（模拟盘/实盘）：App 内填写 API Key / Secret / Passphrase，直接请求 Bitget 接口
  - 历史委托分窗、当前持仓、合约规格、FIFO 配对、成交时间补全与缓存全部移植自电脑版后端
- Gate 今日 TradFi 订单同步（可选）：填写 Gate API Key / Secret
- 数据本地存储：交易记录与凭证保存在手机 App 本地（Android Preferences），卸载 App 会清除

## 使用前准备

1. 手机需能访问 Bitget（系统 VPN/代理即可，App 的原生 HTTP 请求会自动走系统 VPN）
2. 准备 Bitget 模拟盘 API Key（Key、Secret、Passphrase）
3. 可选：Gate API Key / Secret（只用于「同步今日 TradFi 订单」）

## 用 GitHub Actions 打包 APK

本项目自带工作流 `.github/workflows/android-debug.yml`，推送到 GitHub 后自动构建并上传 APK。

1. 在 GitHub 新建一个空仓库（私有仓库也可以）
2. 在本目录初始化并推送：

```bash
git init
git add .
git commit -m "init trade journal mobile"
git branch -M master
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin master
```

3. 打开 GitHub 仓库页面 → **Actions** → **Build Android Debug APK** → 等待运行完成
4. 在该次运行的 **Artifacts** 区域下载 `trade-journal-debug-apk`（zip），解压得到 `app-debug.apk`
5. 传到安卓手机，允许「安装未知来源应用」后安装

> 说明：
> - 每次构建的 debug 签名可能不同，覆盖安装失败时需先卸载旧版再安装；卸载会清空本机 App 数据。
> - 也可以在 Actions 页面点击 **Run workflow** 手动重新构建。

## 手机端首次使用

1. 安装 APK 并打开，点击左上角菜单进入 **设置**
2. 填写 Bitget 模拟盘 API Key、Secret、Passphrase，保持「模拟盘（Demo）」，点 **保存凭证**
3. 点 **测试连接**，看到「Bitget 连接成功」即表示手机网络和凭证正常
4. （可选）填写 Gate API 凭证并保存
5. 进入 **交易记录** → 点击 **同步 Bitget**，即可从 Bitget 拉取成交记录并自动配对
6. 之后可正常新增/编辑交易、填写复盘笔记、在 **复盘分析** 和 **仓位计算** 中查看统计

## 本地开发 / 预览（可选）

```bash
npm install
npm run dev        # 浏览器预览（凭证保存在浏览器 localStorage）
npm run build      # 类型检查 + 构建 dist/
npx cap sync android
```

> 浏览器预览时，Bitget/Gate 接口会受浏览器跨域（CORS）限制，同步功能可能报网络错误；
> 安装到手机的 APK 使用 Capacitor 原生 HTTP 请求，不受 CORS 限制，并能自动走手机系统 VPN。

本地直接构建 APK（需安装 JDK 21 + Android SDK + Android Studio）：

```bash
npm run build
npx cap add android   # 仅首次
npx cap sync android
npm run apk           # 生成 android/app/build/outputs/apk/debug/app-debug.apk
```

## 目录说明

- `src/lib/tradeStore.ts`：交易记录本机存储
- `src/lib/credentials.ts`：Bitget / Gate 凭证本机存储
- `src/lib/bitgetClient.ts`：Bitget 客户端（签名、同步、配对逻辑）
- `src/lib/gateClient.ts`：Gate TradFi 客户端
- `src/lib/http.ts`：原生 HTTP（CapacitorHttp）封装，绕过 CORS 并使用系统 VPN
- `src/pages/SettingsPage/`：凭证配置页
- `android/`：若仓库中尚无此目录，GitHub Actions 会自动执行 `npx cap add android` 生成

## 安全提示

- 只建议在 App 中保存 Bitget **模拟盘** API 凭证；不要把真实资金账户的密钥放在手机里
- 凭证与交易记录以明文保存在 App 本地存储中，手机上其他拥有 root/调试权限的工具可能读取
- 如怀疑凭证泄露，请立刻到交易所作废该 API Key
