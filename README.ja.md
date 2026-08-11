[English](README.md) | [中文](README.zh-CN.md) | **日本語**

# film-studio-dashboard 映像制作ワークベンチのダッシュボード

[film-studio](https://github.com/zq940222/Claude-Code-Film-Studio) 映像制作ワークベンチの**可観測＆オーケストレーション・コンソール**です。ローカル web アプリで、作業ディレクトリを選ぶと、すべてのプロジェクトをグラフィカルに観測できるだけでなく（各段階の進捗と承認ゲート、ショットの四状態グリッドと完成尺の再生、設定画ギャラリーとスタイルロック、脚本／レビュー文書のプレビュー、公開素材とクレジットボード）、ワンクリックで claude / codex に各制作段階——脚本、絵コンテ、設定画、映像生成、ファイナルカット、公開——を実行させられます。承認ゲートはタスクパネルで確認します。

## オーケストレーション（v0.5 新機能）

- **実行ボタン**：プロジェクトページの「次のステップを実行」で推奨段階を実行、「段階 ▾」メニューで任意の段階を実行。トップページから対話式で新規プロジェクトも作成可能
- **タスクパネル**：ライブストリーミングログ（SSE）。正常終了は「ターン終了」であり「全部完了」ではない——いつでも入力欄からエンジンに返信して続行（ゲート確認・修正指示）、キャンセルも可能
- **エンジン切替**：トップバーで claude / codex を切替（新規タスクのみに影響）。claude は film-studio プラグインの完全な制作フローを使用、codex は互換プロンプト駆動で忠実度は低め
- **環境パネル**：Claude Code／ログイン状態／film-studio プラグイン／Codex／dreamina CLI／Node を検出し、足りないものをワンクリックでインストール（claude ログインは OAuth のためターミナルを起動）
- **生成方式**：dreamina CLI があれば CLI 経由、なければ自動的にブラウザ自動化（即夢 web 版をエンジンが操作）にフォールバック（手動強制も可）

## 境界（v0.5 改訂：読み取り専用オブザーバーからオーケストレーション・コンソールへ）

- **観測側は読み取り専用のまま**：スキャンとプレビューはワークスペースのファイルを一切変更しません。
- **操作はエンジン経由**：段階の実行とゲート確認は claude / codex セッションで行われます——ダッシュボード自身がワークスペースを直接書き換えることはなく、ターミナルで `/script` を実行するのと同じ仕組みです。エンジンは bypassPermissions / danger-full-access で動作し、本人によるターミナル認可と等価です。
- 4 つの承認ゲートはタスクパネルで確認する方式に変更（v0.5 より前の「ゲートは Claude Code の対話内でのみ確認」のルールを変更。プラグインリポジトリ ADR-0001 の「厳格読み取り専用」条項は本リポジトリには適用されなくなりました）。
- サーバーは `127.0.0.1` のみにバインド。変更系エンドポイントには同一オリジンチェック、メディアエンドポイントにはパストラバーサル対策があります。
- プラグインとのファイル契約は不変です（`project.json` / `shotlist.json` / ディレクトリ規約）。

## インストールと使い方（デスクトップインストーラー、Node 不要）

Node のインストールやコマンド入力をしたくない方は、インストーラーをダウンロードしてダブルクリックするだけです：

- **Windows**：[FilmStudioDashboard-Setup.exe](https://github.com/zq940222/film-studio-dashboard/releases/latest/download/FilmStudioDashboard-Setup.exe) をダウンロードしてダブルクリック——自動でインストール・起動し、デスクトップに「Film Studio Dashboard」アイコンが追加されます。初回起動時に SmartScreen が表示された場合は「詳細情報 → 実行」をクリックしてください（インストーラーはコード署名されていません）。
- **macOS**（Intel / Apple Silicon 共通のユニバーサル版）：[FilmStudioDashboard.dmg](https://github.com/zq940222/film-studio-dashboard/releases/latest/download/FilmStudioDashboard.dmg) をダウンロードし、アプリを「アプリケーション」にドラッグします。Apple の公証（notarization）を受けていないため、初回は**アイコンを右クリック →「開く」**で起動してください。「壊れている／検証できない」と表示される場合は、「システム設定 → プライバシーとセキュリティ」で「このまま開く」をクリックするか、ターミナルで `xattr -cr "/Applications/Film Studio Dashboard.app"` を実行してから開き直してください。

デスクトップ版の機能は CLI 版と完全に同一です（同じサーバー・同じ画面。ウィンドウがブラウザの役割を果たします）。CLI 版 `fsd` が起動中の場合、デスクトップ版は新しいサーバーを立てずにそれを再利用します。更新は新しいインストーラーを上書きインストールするだけです。

## インストールと使い方（コマンドライン、Windows を含む全プラットフォーム）

前提：Node ≥ 18 がインストール済みであること。リリースはビルド済みなので、インストールは高速です。

```bash
# インストール（GitHub Release のビルド済みパッケージ、npm アカウント不要）
npm i -g https://github.com/zq940222/film-studio-dashboard/releases/latest/download/film-studio-dashboard.tgz
```

インストール後、**日々の起動はこの 3 文字だけ**です：

```bash
fsd
```

引数は不要です——前回使った作業ディレクトリ（`~/.film-studio-dashboard/config.json` に記録）を開き、ブラウザも自動で立ち上がります。ディレクトリを切り替えるときなどだけ引数を渡します：

```bash
fsd "D:/your-workspace"   # 作業ディレクトリを切り替え（省略可。起動後に画面でも選べます）
fsd update                # 最新リリースに更新（同じ URL を取り直す）
fsd version               # バージョンを表示
fsd help                  # ヘルプを表示
```

> `fsd` は `film-studio-dashboard` の短いエイリアスで、グローバルインストール時に一緒に入ります。上記のどのコマンドでも両者は完全に等価です。

<http://127.0.0.1:5799> を開きます。環境変数 `PORT` でポートを変更でき、`--no-open` を付けるとブラウザを自動で開きません。

## ソースから実行 / 開発

```bash
git clone https://github.com/zq940222/film-studio-dashboard.git
cd film-studio-dashboard
npm install
npm run build        # web/dist と server/dist をビルド
npm start -- "D:/your-workspace"

npm run dev          # 開発モード（ビルド不要、その場でコンパイル）：server(5799, tsx watch) + web(5173, vite) を並行実行。フロントは /api と /media をプロキシ

# デスクトップインストーラー（Electron シェルは desktop/ に。先にルートで npm run build を実行）
npm --prefix desktop install
npm --prefix desktop run dist:win   # Windows インストーラー。macOS では dist:mac
```

## 技術スタック

- フロントエンド：Vite + React + TypeScript、手書き CSS（デザインシステムは `design-system/`、ui-ux-pro-max が生成）。
- バックエンド：Express + TypeScript。観測：純粋な読み取り専用ファイルスキャン + mtime/TTL キャッシュ、3 秒ポーリング。オーケストレーション：ヘッドレス claude/codex セッションの spawn（stream-json / exec --json）、SSE ストリーミング、taskkill によるツリーキャンセル。
- 共有型：`shared/types.ts`（ワークスペースのファイル形式契約を TypeScript 化したもの）。
