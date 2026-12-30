/**
 * Googleログイン（Google Identity Services のトークン方式）と Google ドライブ操作。
 * CapLog と同じ方式: ログイン状態とアクセストークンを localStorage に保存し、
 * 再訪問時は有効なトークンを再利用、期限切れなら無言で再取得を試みる。
 */

import { checkAdsAllowlist } from './adsOff.ts'
import { createTokenWaiter } from './tokenWaiter.ts'

export const driveConfig = {
  // 保存先のフォルダー名。言語に関わらず同じ（英語のユーザーに日本語のフォルダーが作られないように）
  folderName: 'Headache_Log',
  // 以前のバージョンで作られたフォルダー名。見つかったら、中のデータごと folderName に名前を変えて引き継ぐ
  legacyFolderNames: ['頭痛と気圧の記録'],
  // 公開されるクライアントID（秘密ではない）。CapLog と同じ OAuth クライアントを使う。
  // 別のクライアントを使う場合は .env.local の VITE_GOOGLE_CLIENT_ID で上書きする。
  clientId:
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
    '62584118958-jp6hctllnodp26q1o686eemhi37gttnc.apps.googleusercontent.com',
  scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile',
}

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'

const TOKEN_KEY = 'headache-drive-token'
const SESSION_KEY = 'headache-drive-session'

let accessToken: string | null = null
/** accessToken の期限 (epoch ms) */
let tokenExpiresAt = 0
/** この余裕を切ったら、期限切れとして取り直す */
const TOKEN_MARGIN_MS = 30_000
let folderIdCache: string | null = null
/**
 * 前回ログインしたアカウント（Google のアカウント ID）。Google に伝えると、アカウントを選ぶ画面を飛ばせる
 * （Google にそのアカウントでログイン済みなら、ポップアップは開いてすぐ閉じる）。
 * メールアドレスの権限は取っていないので、userinfo の id（ID トークンの sub と同じ値）を使う
 */
let loginHint: string | null = null
/** ドライブへのアクセスのチェックを外された後は、次のログインで確認画面を必ず出す（チェックを入れ直せるように） */
let forceConsent = false

export function setLoginHint(hint: string | null) {
  loginHint = hint
}

export function isDriveConfigured(): boolean {
  return driveConfig.clientId.trim() !== '' && driveConfig.clientId.trim() !== 'YOUR_GOOGLE_CLIENT_ID'
}

export function hasSession(): boolean {
  try {
    return localStorage.getItem(SESSION_KEY) === '1'
  } catch {
    return false
  }
}

export function setSession(active: boolean) {
  try {
    if (active) localStorage.setItem(SESSION_KEY, '1')
    else localStorage.removeItem(SESSION_KEY)
  } catch {
    // 保存できなくても、その回のログインは有効
  }
}

function storeToken(token: string, expiresInSeconds: string | number) {
  const ms = Number(expiresInSeconds) > 0 ? Number(expiresInSeconds) * 1000 : 55 * 60_000
  accessToken = token
  tokenExpiresAt = Date.now() + ms
  try {
    localStorage.setItem(TOKEN_KEY, JSON.stringify({ accessToken: token, expiresAt: tokenExpiresAt }))
  } catch {
    // トークンはメモリ上でも使える
  }
}

/** 前回保存した有効なトークンがあればメモリに戻して true を返す */
export function restoreStoredToken(): boolean {
  try {
    const raw = localStorage.getItem(TOKEN_KEY)
    if (!raw) return false
    const parsed = JSON.parse(raw) as { accessToken?: string; expiresAt?: number }
    if (!parsed.accessToken || !Number.isFinite(parsed.expiresAt)) return false
    if ((parsed.expiresAt as number) <= Date.now() + TOKEN_MARGIN_MS) return false
    accessToken = parsed.accessToken
    tokenExpiresAt = parsed.expiresAt as number
    return true
  } catch {
    return false
  }
}

export function clearToken() {
  accessToken = null
  try {
    localStorage.removeItem(TOKEN_KEY)
  } catch {
    // 無視
  }
}

function waitForGis(timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tick = () => {
      if (typeof google !== 'undefined' && google.accounts?.oauth2) resolve()
      else if (Date.now() - start > timeoutMs) reject(new Error('google-identity-not-loaded'))
      else setTimeout(tick, 100)
    }
    tick()
  })
}

/** ポップアップが閉じた通知のあと、トークンが届くのを待つ時間 */
const LOGIN_GRACE_MS = 8000
/** ログイン画面を開いたまま放置された時に、待ち続けない時間 */
const LOGIN_TIMEOUT_MS = 3 * 60_000

/**
 * アクセストークンを取得する。
 * 確認画面は、まだ許可していない時だけ Google が出す（prompt ''）。毎回 consent にすると、許可済みでも
 * ログインのたびにアカウント選択と確認画面を通ることになるため。アカウント切替は select_account。
 * ブラウザは、ユーザーの操作から離れたポップアップを止める (popup_failed_to_open)。そのため Google のスクリプトが
 * 読み込み済みなら、await を挟まずにその場で requestAccessToken を呼ぶ（呼び出し元も、操作の直後に呼ぶこと）。
 */
export function getAccessToken(interactive = true, promptOverride: string | null = null): Promise<string> {
  // 同時に送った通信がそろって期限切れになっても、取り直しは1回だけにする（ポップアップを重ねない）
  if (!interactive && pendingToken) return pendingToken
  const request =
    typeof google !== 'undefined' && google.accounts?.oauth2
      ? requestToken(interactive, promptOverride)
      : waitForGis().then(() => requestToken(interactive, promptOverride))
  const pending = request.finally(() => {
    if (pendingToken === pending) pendingToken = null
  })
  pendingToken = pending
  return pending
}

/** 取得中のトークン */
let pendingToken: Promise<string> | null = null

function requestToken(interactive: boolean, promptOverride: string | null): Promise<string> {
  // ポップアップが閉じた通知は、ログインが成功していても、スマホなどでトークンより先に届くことがある。
  // すぐ失敗にせず、猶予の間にトークンが届けば成功にする（詳しくは tokenWaiter.ts）
  const waiter = createTokenWaiter<string>({ graceMs: LOGIN_GRACE_MS, timeoutMs: LOGIN_TIMEOUT_MS })
  const client = google.accounts.oauth2.initTokenClient({
    client_id: driveConfig.clientId,
    scope: driveConfig.scope,
    callback: (res) => {
      if (res.error) {
        waiter.fail(res.error)
        return
      }
      // ログインの確認画面では、項目ごとにチェックを外して許可できる。ドライブへのアクセスが外されていたら失敗にする
      if (!google.accounts.oauth2.hasGrantedAllScopes(res, DRIVE_SCOPE)) {
        forceConsent = true
        waiter.fail('drive_scope_not_granted')
        return
      }
      forceConsent = false
      storeToken(res.access_token, res.expires_in)
      waiter.resolve(res.access_token)
    },
    // ログイン画面を閉じた・開けなかった場合など。これがないと処理が終わらず「接続中」のままになる
    error_callback: (err) => waiter.fail(err.type),
  })
  const prompt = promptOverride ?? (interactive && forceConsent ? 'consent' : '')
  // アカウントを選び直す時は、前回のアカウントを伝えない
  const hint = prompt === 'select_account' ? undefined : (loginHint ?? undefined)
  client.requestAccessToken(hint ? { prompt, login_hint: hint } : { prompt })
  return waiter.promise
}

/** 混雑・一時的な不調で断られた時に、待ってから送り直す間隔 */
const RETRY_WAITS_MS = [600, 2000]

/** 少し待って送り直せば通る見込みのある失敗か */
async function isTemporary(res: Response, method: string): Promise<boolean> {
  if (res.status === 429) return true
  // Google ドライブは、送りすぎの時に 403 を返すこともある
  if (res.status === 403) return /rateLimitExceeded/i.test(await res.clone().text())
  // POST（新しいファイルの作成）は、断られたように見えて実は作られていることがある。二重に作らないよう、送り直さない
  return res.status >= 500 && method !== 'POST'
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  // 期限切れと分かっているトークンでは送らない（必ず 401 になり、往復が無駄になる）
  if (!accessToken || Date.now() > tokenExpiresAt - TOKEN_MARGIN_MS) {
    // 同期の途中でログアウトした時に、ログイン画面を出してしまわないように
    if (!accessToken && !hasSession()) throw new Error('signed-out')
    await getAccessToken(false)
  }
  let renewed = false
  let retries = 0
  for (;;) {
    const token = accessToken
    const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } })
    if (res.ok) return res
    if (res.status === 401 && !renewed && hasSession()) {
      renewed = true
      // 待っている間に、ほかの通信が取り直していれば、それを使う
      if (accessToken === token) await getAccessToken(false)
      continue
    }
    if (retries < RETRY_WAITS_MS.length && (await isTemporary(res, init.method ?? 'GET'))) {
      const wait = RETRY_WAITS_MS[retries++] * (1 + Math.random() / 2)
      await new Promise((resolve) => setTimeout(resolve, wait))
      continue
    }
    // フォルダーが消されていたら、次の同期で探し直す（作り直す）
    if (res.status === 404) folderIdCache = null
    throw new Error(`drive-request-failed-${res.status}`)
  }
}

/** 指定の名前のフォルダーを探して ID を返す（なければ null）。同じ名前が複数あれば、どの端末でも同じもの（最初に作ったもの）を使う */
async function findFolder(name: string): Promise<string | null> {
  const escaped = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  const q = encodeURIComponent(`name='${escaped}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)
  const list = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&orderBy=createdTime&spaces=drive`)
  const { files } = (await list.json()) as { files?: { id: string }[] }
  return files && files.length > 0 ? files[0].id : null
}

/**
 * アプリ用フォルダー(Headache_Log)の ID を返す。なければ作る。
 * 以前のバージョンで作られたフォルダー（日本語名）が残っていれば、中のファイルごと名前を変えて引き継ぐ。
 */
export async function ensureFolder(): Promise<string> {
  if (folderIdCache) return folderIdCache

  const current = await findFolder(driveConfig.folderName)
  if (current) return (folderIdCache = current)

  for (const legacyName of driveConfig.legacyFolderNames) {
    const legacy = await findFolder(legacyName)
    if (!legacy) continue
    try {
      await driveFetch(`https://www.googleapis.com/drive/v3/files/${legacy}?fields=id`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: driveConfig.folderName }),
      })
    } catch (e) {
      // 名前を変えられなくても、旧フォルダーのまま使い続ける（同期は止めない）
      console.error('[folder-rename]', e)
    }
    return (folderIdCache = legacy)
  }

  const created = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: driveConfig.folderName, mimeType: 'application/vnd.google-apps.folder' }),
  })
  return (folderIdCache = ((await created.json()) as { id: string }).id)
}

export interface UserInfo {
  /** Google のアカウント ID（次回のログインで、アカウントを選ぶ画面を飛ばすために使う） */
  id: string | null
  email: string | null
  name: string | null
  picture: string | null
}

export async function fetchUserInfo(): Promise<UserInfo> {
  try {
    const res = await driveFetch('https://www.googleapis.com/oauth2/v2/userinfo')
    const data = (await res.json()) as { id?: string; email?: string; name?: string; picture?: string }
    void checkAdsAllowlist(driveFetch, data.email) // 広告を出さない人なら、広告を消す
    return { id: data.id ?? null, email: data.email ?? null, name: data.name ?? null, picture: data.picture ?? null }
  } catch {
    return { id: null, email: null, name: null, picture: null }
  }
}

/** トークンを失効させ、保存済みのログイン状態を消す */
export function signOutDrive() {
  const token = accessToken
  setSession(false)
  folderIdCache = null
  clearToken()
  if (token && typeof google !== 'undefined' && google.accounts?.oauth2) {
    google.accounts.oauth2.revoke(token, () => {})
  }
}

export interface DriveFile {
  id: string
  name: string
  modifiedTime: string
}

/**
 * 指定した親フォルダーの中に、名前のフォルダーを探す。無ければ作る。
 * 書き出し（Excel・写真・JSONデータ）を、1つのフォルダーにまとめるのに使う
 */
export async function ensureSubfolder(parentId: string, name: string): Promise<string> {
  const escaped = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  const q = encodeURIComponent(
    `name='${escaped}' and mimeType='application/vnd.google-apps.folder' and '${parentId}' in parents and trashed=false`,
  )
  const list = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&orderBy=createdTime&spaces=drive`,
  )
  const { files } = (await list.json()) as { files?: { id: string }[] }
  if (files && files.length > 0) return files[0].id
  const created = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }),
  })
  return ((await created.json()) as { id: string }).id
}

export interface DriveFolder {
  id: string
  name: string
}

/** 指定フォルダーの直下にあるサブフォルダー一覧（新しい順）。読み込む書き出しのフォルダーを選ぶのに使う */
export async function listSubfolders(parentId: string): Promise<DriveFolder[]> {
  const q = encodeURIComponent(`'${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`)
  const data = (await (
    await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&orderBy=createdTime desc&spaces=drive`)
  ).json()) as { files?: DriveFolder[] }
  return data.files ?? []
}

/** フォルダー内のファイルを全件取得する（書き出しのサブフォルダーは含めない） */
export async function listFolderFiles(folderId: string): Promise<DriveFile[]> {
  const q = encodeURIComponent(
    `'${folderId}' in parents and mimeType!='application/vnd.google-apps.folder' and trashed=false`,
  )
  const files: DriveFile[] = []
  let pageToken = ''
  do {
    const url =
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,modifiedTime)` +
      `&pageSize=1000&spaces=drive${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`
    const data = (await (await driveFetch(url)).json()) as { files?: DriveFile[]; nextPageToken?: string }
    files.push(...(data.files ?? []))
    pageToken = data.nextPageToken ?? ''
  } while (pageToken)
  return files
}

export async function downloadText(fileId: string): Promise<string> {
  return (await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`)).text()
}

export async function downloadBlob(fileId: string): Promise<Blob> {
  return (await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`)).blob()
}

export interface UploadParams {
  /** 指定すると既存ファイルの内容を更新する */
  id?: string
  name: string
  mimeType: string
  blob: Blob
  parentId: string
}

export async function uploadFile({ id, name, mimeType, blob, parentId }: UploadParams): Promise<{ id: string; modifiedTime: string }> {
  const metadata = id ? { name } : { name, parents: [parentId] }
  const boundary = `headache-${Date.now()}`
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    blob,
    `\r\n--${boundary}--`,
  ])
  const base = 'https://www.googleapis.com/upload/drive/v3/files'
  const url = `${id ? `${base}/${id}` : base}?uploadType=multipart&fields=id,modifiedTime`
  const res = await driveFetch(url, {
    method: id ? 'PATCH' : 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  })
  return (await res.json()) as { id: string; modifiedTime: string }
}

export async function deleteFile(fileId: string) {
  await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, { method: 'DELETE' })
}
