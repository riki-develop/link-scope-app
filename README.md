# LinkScope

公開 Web ページに含まれるリンクを抽出し、リンク切れやリダイレクトを確認するツールです。

## 技術スタック

| 用途 | 技術 |
| --- | --- |
| フロントエンド | React、TypeScript、Vite、SCSS |
| スキャン API | Netlify Functions |
| リンクの抽出 | Cheerio（HTML）、Playwright Core と Chromium（Browser） |
| 開発環境 | Node.js 20.19.0 以上、pnpm |

## 使い方

1. `Page URL` に確認したい公開ページの URL を入力します。
2. `Scan mode` を選び、`Scan` を押します。
   - **HTML（初期設定）** はサーバーから返された HTML を対象にします。
   - **Browser** は Chromium で JavaScript を実行した後のページを対象にします。JavaScript で追加されるリンクも確認できます。
3. 結果一覧でリンク先の HTTP ステータス、リダイレクト先、応答時間を確認します。`Export CSV` で結果を保存できます。

重複を除いた先頭 150 件までのリンクを検査します。

## ローカルで起動

```bash
pnpm install
pnpm dev
```

ブラウザーで `http://localhost:8888` を開きます。スキャンの実行には `netlify/functions` 配下の関数が必要です。現在のリポジトリには関数の実装が含まれていません。
