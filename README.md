# LINE 天氣機器人

輸入縣市名稱，回覆中央氣象署「今明 36 小時天氣預報」（開放資料 F-C0032-001）。
需要 Node.js 22.9 以上。

## 1. 申請金鑰

1. **氣象署授權碼**：到 <https://opendata.cwa.gov.tw> 註冊並登入，在會員頁面取得授權碼。
2. **LINE 官方帳號**：到 <https://manager.line.biz> 建立官方帳號，在「設定 > Messaging API」啟用 Messaging API。
3. **LINE 金鑰**：到 <https://developers.line.biz/console/> 開啟該 channel：
   - Basic settings：複製 `Channel secret`
   - Messaging API：在 `Channel access token (long-lived)` 按 Issue 後複製

## 2. 設定與啟動

```
npm install
copy .env.example .env
```

用編輯器打開 `.env`，貼上三組金鑰，然後：

```
npm run weather 臺中    （先單獨測試氣象資料）
npm start               （啟動機器人）
```

如果 PowerShell 顯示「系統上已停用指令碼執行」，把 `npm` 改成 `npm.cmd`。

## 3. 讓 LINE 連到你的電腦

LINE 只能連到公開的 HTTPS 網址。開發時可用 VS Code 內建的連接埠轉送：

1. 保持 `npm start` 執行中，打開 VS Code 下方的「連接埠 (Ports)」面板。
2. 轉送連接埠 `3000`（需登入 GitHub 或 Microsoft 帳號）。
3. 在該列按右鍵，把「連接埠可見度」改為「公用 (Public)」。
4. 複製轉送網址，後面加上 `/webhook`，例如 `https://xxxx-3000.asse.devtunnels.ms/webhook`。

也可以改用 ngrok：`ngrok http 3000`。

## 4. 設定 Webhook

1. 在 LINE Developers 的 Messaging API 頁籤，把上面的網址貼到 `Webhook URL`，按 Update。
2. 按 Verify，應顯示 Success。
3. 開啟 `Use webhook`。
4. 在 LINE 官方帳號管理頁面的「回應設定」關閉「自動回應訊息」，避免重複回覆。
5. 掃描 QR code 加好友，傳送「臺中」試試看。

電腦關機或程式停止後機器人就不會回覆；要全天運作需部署到雲端主機，並在主機上設定同樣三個環境變數。

## 檔案說明

| 檔案 | 用途 |
| --- | --- |
| `index.js` | 啟動伺服器、接收 LINE Webhook |
| `bot.js` | 判斷要回覆什麼 |
| `weather.js` | 辨識縣市、取得氣象資料 |
| `texts.js` | 機器人的台詞與聊天關鍵字（想改說話內容改這裡） |
| `messages.js` | 訊息與卡片外觀 |
| `cli.js` | 在終端機測試天氣查詢 |
| `bot.test.js` | 自動測試（`npm test`） |
