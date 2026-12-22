# 交易复盘 2.0 · Android 手机独立版

不依赖电脑的安卓 App：交易记录、复盘笔记、统计分析和仓位计算全部在手机上运行；Bitget / Gate 同步由 App 直接调用交易所接口，不再需要本机的 NestJS 服务。

> 电脑版项目在上一级目录（`app_4jue18pxg5suc`），与本目录完全独立，互不影响。

## 手机界面

以下是移动浏览器中的示例数据。首次使用不会创建示例交易。

<img src="docs/dashboard.png" alt="月度看板" width="31%"> <img src="docs/review.png" alt="每日复盘" width="31%"> <img src="docs/analysis.png" alt="表现分析" width="31%">

## 功能

- 看板按本地日期展示当月已实现盈亏，点日期查看当日明细和日记，点月份返回本月。
- 交易列表可按标的、策略、标签、笔记、方向、日期、状态和盈亏筛选。顶部来源选择器在各主页间共用，自动同步不会切换来源。在分析页的「表现对比」点「来源」可比较当前周期的分组盈亏、胜率和盈亏比。
- 记一笔可选持仓或已平仓。手动交易的净盈亏为方向调整后的价差乘以数量和合约乘数，再扣除总费用。交易所记录仅能编辑笔记、策略和标签。
- 复盘日记按天保存，全部来源共用。待复盘收集未填写出场笔记的已平仓交易。草稿只在当前会话暂存，正式保存后才写入持久存储。
- 分析页支持按策略、标的、情绪、标签和星期展开明细，可查看月度趋势、金额分布、连续盈亏和回撤。
- 保存凭证后会立即同步。打开应用时先读取本机记录，再自动同步已配置的 Bitget 和 Gate。回到前台时，距上次发起请求满 60 秒会再更新一次。同步期间可切换页面，断网重连后会重新检查。
- 右上角的同步图标可查看进度、失败信息、取消正在读取的任务或手动补查。删除本机交易后，继续保留凭证可能会在下次同步时重新导入交易，已删除的笔记不会恢复。
- Bitget 同步（模拟盘/实盘）：App 内填写 API Key / Secret / Passphrase，直接请求 Bitget 接口
  - 快速同步会检查已有品种、当前持仓和流水中的品种。首次默认扫全部可交易和只允许平仓的品种。只交易少数品种时，可选「指定品种」，填写实际品种代码（含 .s 或 .pro 后缀）。
  - 历史委托按品种、日期和游标读取。同步资金流水需要统一账户管理只读权限。优先显示成交或流水时间，只有日期的近期委托会在同步保存后自动尝试按时间区间定位并缓存，估算时刻带「约」。查询没有结果时保留原日期。
  - 盈亏优先取平仓余额变化，能确认开仓流水时按数量计入开仓费用。同一笔平仓拆分时按数量分摊。无可用流水时用委托价、合约乘数、当前汇率与开仓费率估算。详情页说明金额来源并展示毛盈亏和费用，统计使用记录中的盈亏。
  - 流水缺失时按反向委托先后配对，跨窗口开仓、对冲或指定仓位平仓可能存在差异。同步按订单更新，不清空未匹配的旧交易。
- Gate 今日 TradFi 订单同步（可选）：填写 Gate API Key / Secret
- 数据本地存储：交易记录与凭证保存在手机 App 本地（Android Preferences），卸载 App 会清除

## 数据与升级

手动记录无需配置账户。同步前请配置相应交易所的只读凭证。Bitget 的模拟盘和实盘记录共用同一来源，请勿混用。

本版沿用原包名和交易存储键。覆盖安装需要相同签名。如果 Android 拒绝更新，请先保留旧版和本机数据，检查签名。卸载或清空应用数据会删除交易、日记和凭证。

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
> - 每次构建的 debug 签名可能不同，需要保留原有记录时请使用相同签名覆盖安装。
> - 也可以在 Actions 页面点击 **Run workflow** 手动重新构建。

## 手机端首次使用

1. 从「记一笔」录入标的、入场价格和数量，保存持仓。已结束的交易可以直接选「已平仓」。
2. 在交易详情选择「记录平仓」，填写出场价格和时间。
3. 在「复盘」补写单笔反思，或在「每日复盘」记录执行情况和下次计划。
4. 如需同步，点右上角齿轮配置交易所。保存后自动更新，已配置过的账户无需再次设置。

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

## 固定签名、覆盖升级与数据备份（v2.1 起）

- 从 v2.1 起，GitHub Actions 使用仓库 Secrets 中的固定签名密钥构建 **release APK**（`assembleRelease`），以后新版本可以直接覆盖安装旧版本，本机数据保留，无需卸载。
- 需要在 GitHub 仓库 `Settings -> Secrets and variables -> Actions` 中配置以下 Secrets（切勿提交到代码仓库）：
  - `ANDROID_KEYSTORE_BASE64`：签名 keystore 的 base64
  - `ANDROID_KEYSTORE_PASSWORD`：keystore 密码
  - `ANDROID_KEY_ALIAS`：密钥别名
  - `ANDROID_KEY_PASSWORD`：密钥密码
- 每次推送自动递增 `versionCode`，并把 APK 发布到 GitHub Release：
  - 固定下载地址（始终是最新版）：https://github.com/643270075/master/releases/latest/download/trade-journal.apk
  - Release 页面：https://github.com/643270075/master/releases
- App 的「设置 -> 本机数据」新增「导出备份 / 导入备份」：
  - 导出内容包含交易记录、单笔复盘、每日日记、回放训练、仓位测算偏好和订单时间缓存（不含 API 凭证）。
  - 换机或清除数据后，导入备份并重新填写 API 凭证即可恢复。
- 从旧的临时 debug 签名版本切换到固定签名版本需要最后卸载一次；之后升级都不需要卸载。
## 桌面一键发版脚本

- 电脑桌面已生成 `发版-交易复盘.cmd`，以后改完代码直接双击它即可：
  1. 自动做本地类型检查与前端构建（检查不通过会中止，不会推送坏代码）；
  2. 提示输入本次更新说明（直接回车使用默认说明），自动提交全部改动；
  3. 推送到 GitHub `master`，触发固定签名 APK 构建；
  4. 等待 GitHub Actions 完成并显示最新 APK 的固定下载地址（成功后自动打开 Release 页面）。
- 如果当前没有新改动，会询问是否重新触发一次云端打包。
- 脚本实现位于 `scripts/release.ps1`（调用 WorkBuddy 自带的 PortableGit 与 Node，无需额外安装环境）。
- 桌面上的 `发版-交易复盘.cmd` 不在 Git 仓库里；如果换了电脑或移动了项目文件夹，需要重新创建桌面快捷脚本。
