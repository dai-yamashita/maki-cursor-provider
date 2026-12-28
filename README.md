# maki-cursor-provider

Cursor のサブスクリプションを、maki のモデルとして使うパッケージです。ツールの実行は maki が続けます。このパッケージは maki 本体には入りません。

2026-11-30 に Cursor は Grok Build へ改名され、Cursor CLI は Grok Build CLI (`grok`) に統合されました。既存の Cursor プランはそのまま継続し、`cursor-agent` / `agent` も動きます。このパッケージは **Cursor のエージェント API** を使うので、Cursor Team などの Cursor プランで Grok 4.7 / 4.6 / 4.5 や Composer 2.5 を使えます。

The X Subscription / `XAI_API_KEY` を使う場合は、maki 標準の `xai` プロバイダ（`cli-chat-proxy.grok.com/v1`）を使ってください。このパッケージとは別のログインです。

中のプロキシは Cursor の非公開エージェント API を呼びます。Cursor は、利用者のトークンでこの種の非公開エンドポイントを呼ぶ第三者ツールを利用規約に反すると説明しています。入れるかどうかは、このリポジトリを使う人の判断です。

maki 0.7.2 以上（v0.8.2 で動作確認済み）と Node.js 22.6 以上が必要です。

## インストール

`~/.config/maki/init.lua` に次を書きます。maki 0.8.2 もパッケージの展開先を `maki.plugin_dir` に出さないので、引き続き `package.path` を渡します。

```lua
maki.pack.add({
  "https://github.com/dai-yamashita/maki-cursor-provider",
}, {
  load = function(package)
    require("cursor").setup(package.path)
  end,
})
```

初回起動で、このパッケージの権限を承認します。承認のあと、ターミナルでログインします。

```sh
maki auth login cursor
```

ログインできたかは、次の 2 つで確認します。

```sh
maki auth status
maki models | grep '^cursor/'
```

`maki auth status` は provider を引数に取りません。`maki auth status cursor` は maki 0.7 では使えません。出力に `cursor` の行があれば登録されています。

## モデル

既定は `cursor/auto` です。実際に使えるモデルはログイン中の Cursor アカウントから取得します。現在の例:

- `cursor/auto`
- `cursor/grok-4.7`, `cursor/grok-4.7-xhigh-fast`, `cursor/grok-4.7-xhigh-fast-500k`
- `cursor/grok-4.6`, `cursor/cursor-grok-4.6-xhigh-fast`
- `cursor/composer-2.5`
- `cursor/claude-opus-5`, `cursor/claude-opus-5-high-fast-1m`, `cursor/claude-fable-5`
- `cursor/gpt-6.2-sol`, `cursor/gpt-6.2-astra`
- `cursor/gemini-4-neon`, `cursor/kimi-k3`, `cursor/glm-5p3`, `cursor/deepseek-v41-flash-1017`

既定は短い context です。Grok 4.7 の 500k や Claude / GPT などの 1m は、`-500k` / `-1m` の ID を選んだときだけ使います。モデル一覧が取れないときだけ、パッケージ内のフォールバック一覧を使います。長文脈の行は live カタログがあるときだけ出ます。

Cursor のトークンは maki のプラグイン認証ストア（state ディレクトリの `auth/plugins/cursor.json`）だけに置きます。パッケージのチェックアウトにも、プロキシの state ディレクトリにも置きません。古い `credentials.json` は初回に一度だけ取り込み、取り込み後に削除します。会話の記録は state ディレクトリの `maki-cursor-provider/` に置くので、パッケージを更新しても消えません。

プロキシの依存関係は、ログイン時にチェックアウトの `proxy/` へ `npm ci` します。

## 接続先

- 認証・モデル一覧・利用量: `https://api2.cursor.sh`
- エージェントの Run: `GetServerConfig` が返す `agentUrlConfig.agentnUrl`（例: `https://agentn.global.api5.cursor.sh`）。Team やリージョンごとに変わります。解決に失敗したときは `api2.cursor.sh` にフォールバックします。

`CURSOR_API_URL` で制御系の接続先、`CURSOR_AGENT_URL` で Run の接続先を上書きできます。`CURSOR_CLIENT_VERSION` で `x-cursor-client-version` を固定できます。指定がなければ、ローカルの `cursor-agent` / `grok` のバージョンから決めます。

## 利用枠と状態ディレクトリ

Cursor の利用枠はプランによって期間が違います。

- Cursor Team / 旧 Cursor プラン: 月次の「含まれる API 利用枠」。100% になると、auto バケット以外の名前付きモデル（GLM / DeepSeek / Claude / GPT など）が `resource_exhausted` または `not_found` で拒否されます。プロキシは起動時に `GetCurrentPeriodUsage` を読み、枯渇していれば上流へ送らずに 400 `insufficient_quota` とリセット日・代替モデルを返します。`cursor/auto` と auto バケットのモデル（Grok / Composer など）は引き続き使えます。
- The X Subscription: 週次の共有プール。`GetPlanInfo` の `includedUsagePeriod` が `weekly` のときは `totalPercentUsed` で判定します。第三者モデルは別課金です。

セッションが別のモデルを保存している場合は、明示的に上書きして再開します。

```sh
maki -m cursor/grok-4.7 -r <SESSION_ID>
```

会話の記録は state ディレクトリに保存し、7 日を過ぎたものと、上限を超えた古いものから削除します。

- `MAKI_CURSOR_CONVERSATIONS_MAX_FILES`（既定 5000）
- `MAKI_CURSOR_CONVERSATIONS_MAX_BYTES`（既定 2 GiB）

## 開発（テスト）

プロキシのテストは Node.js 22 以上で実行します。CI と同じコマンドです。

```sh
cd proxy
npm ci --omit=dev
node --experimental-strip-types --disable-warning=ExperimentalWarning --test --test-concurrency=1 test/*.test.ts
```

`--test-concurrency=1` は、h2 ブリッジのテストが実際のポートと子プロセスを使うためです。

## 困ったとき

`maki auth status` に `cursor` の行が出ないときは、そのプロセスでこのプラグインが登録されていません。

```sh
maki auth status 2>&1 | grep -i 'cursor\|warning\|failed to load'
```

- `unknown field 'session_id'` が出る場合は、maki が古いか、このパッケージが古い版です。maki 0.7.2 以上（v0.8.2 で確認）と最新のパッケージを使ってください。`plugin.toml` の `min_maki_version` は 0.7.2 です。
- `--no-plugins` を付けないでください。このオプションは `init.lua` を読まないので、プラグインは登録されません。
- パッケージがインストールされ、承認されているか確認します。`~/.local/share/maki/site/pack-approvals.json` に `maki-cursor-provider` があり、`providers` に `cursor` が入っている必要があります。
- `maki models` に `cursor/` が出ないときは、`proxy.log` の `cursor usage` と `agent url` の行を見ます。Run だけが失敗する場合は `GetServerConfig` の接続先を確認してください。
- Run が `not_found` で失敗したときは、`maki models | grep '^cursor/'` で今使える ID を確認し、`cursor/grok-4.7` や `cursor/auto` に切り替えて再開できます。Grok 4.6 の picker ID は `cursor/cursor-grok-4.6-xhigh-fast` のように `cursor-grok-` で始まります。短い context の picker ID は Run にそのまま渡します。`cursor/grok-4.7-xhigh-fast-500k` のような長文脈 ID は、公式 slug と `context=500k` に写してから送ります。
- トークンの更新に失敗したとき、または `unauthenticated` のときは、`maki auth login cursor` をやり直してください。ブラウザログインの更新は `POST /oauth/token` を使います。Cursor 側でセッションが終了している（`shouldLogout`）と、再ログイン以外に復旧できません。
- 接続先やクライアント版を固定するときは `CURSOR_API_URL`、`CURSOR_AGENT_URL`、`CURSOR_CLIENT_VERSION`、`CURSOR_LOGIN_URL` を使います。
- The X Subscription の Grok モデルを使いたい場合は、このパッケージではなく `maki auth login xai` を使います。
