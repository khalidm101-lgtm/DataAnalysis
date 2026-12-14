import { clearCachedToken, getAccessToken } from './googleAuth';

export interface DriveLedgerFile {
  id: string;
  name: string;
  modifiedTime: string;
  size?: string;
  parents?: string[];
}

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Your Google Drive session expired. Please sign in with Google again.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

const DRIVE_FOLDER_NAME = 'Meridian Ledger';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

async function requireToken(): Promise<string> {
  const token = await getAccessToken();
  if (!token) {
    throw new DriveAuthExpiredError('Please sign in with Google to connect Google Drive.');
  }
  return token;
}

async function handleDriveResponse(res: Response, fallbackMsg: string): Promise<Response> {
  if (res.status === 401) {
    clearCachedToken();
    throw new DriveAuthExpiredError();
  }
  if (!res.ok) {
    let detail = fallbackMsg;
    let isInsufficientScope = false;
    try {
      const json = (await res.json()) as {
        error?: {
          message?: string;
          status?: string;
          errors?: Array<{ reason?: string }>;
          details?: Array<{ reason?: string }>;
        };
      };
      if (json.error?.message) {
        detail = json.error.message;
      }
      const lowerMsg = detail.toLowerCase();
      const reasons = [
        ...(json.error?.errors ?? []).map((e) => e.reason ?? ''),
        ...(json.error?.details ?? []).map((d) => d.reason ?? ''),
      ].map((r) => r.toLowerCase());
      if (
        res.status === 403 &&
        (lowerMsg.includes('insufficient authentication scopes') ||
          lowerMsg.includes('insufficient permission') ||
          reasons.includes('insufficientpermissions') ||
          reasons.includes('access_token_scope_insufficient'))
      ) {
        isInsufficientScope = true;
      }
    } catch {
      // keep fallback message
    }
    if (isInsufficientScope) {
      clearCachedToken();
      throw new DriveAuthExpiredError(
        'Google Drive permission was not granted for this session. Click "Sign in with Google" and check the Google Drive permission box on the consent screen.'
      );
    }
    throw new Error(detail);
  }
  return res;
}

export async function ensureMeridianFolder(): Promise<string> {
  const token = await requireToken();
  const query = `mimeType = 'application/vnd.google-apps.folder' and name = '${DRIVE_FOLDER_NAME}' and trashed = false`;
  const searchUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(query)}&fields=files(id,name)&pageSize=5`;

  const searchRes = await handleDriveResponse(
    await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    'Failed to check Google Drive folder.'
  );
  const searchJson = (await searchRes.json()) as { files?: Array<{ id: string; name: string }> };
  const existing = searchJson.files?.[0];
  if (existing?.id) {
    return existing.id;
  }

  const createRes = await handleDriveResponse(
    await fetch(DRIVE_FILES_API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: DRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }),
    'Failed to create Meridian Ledger folder in Google Drive.'
  );
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function listDriveLedgerFiles(): Promise<DriveLedgerFile[]> {
  const token = await requireToken();
  const query = `trashed = false and mimeType != 'application/vnd.google-apps.folder'`;
  const url = `${DRIVE_FILES_API}?q=${encodeURIComponent(query)}&fields=files(id,name,modifiedTime,size,parents)&orderBy=modifiedTime%20desc&pageSize=50`;

  const res = await handleDriveResponse(
    await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    'Failed to list Meridian Ledger files in Google Drive.'
  );
  const json = (await res.json()) as { files?: DriveLedgerFile[] };
  return (json.files ?? []).filter((f) => /\.(db|sqlite|sqlite3)$/i.test(f.name));
}

export async function createDriveLedgerFile(
  fileName: string,
  bytes: Uint8Array
): Promise<DriveLedgerFile> {
  const token = await requireToken();
  const folderId = await ensureMeridianFolder();
  const safeName = /\.(db|sqlite|sqlite3)$/i.test(fileName.trim())
    ? fileName.trim()
    : `${fileName.trim() || 'Meridian_Ledger'}.db`;

  const metadata = {
    name: safeName,
    parents: [folderId],
    mimeType: 'application/x-sqlite3',
  };

  const boundary = `meridian_boundary_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const encoder = new TextEncoder();
  const part1 = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/x-sqlite3\r\n\r\n`
  );
  const part3 = encoder.encode(`\r\n--${boundary}--`);

  const bodyBytes = new Uint8Array(part1.length + bytes.byteLength + part3.length);
  bodyBytes.set(part1, 0);
  bodyBytes.set(bytes, part1.length);
  bodyBytes.set(part3, part1.length + bytes.byteLength);

  const res = await handleDriveResponse(
    await fetch(
      `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,modifiedTime,size,parents`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: bodyBytes,
      }
    ),
    'Failed to save ledger file to Google Drive.'
  );

  return (await res.json()) as DriveLedgerFile;
}

export async function updateDriveLedgerFile(
  fileId: string,
  bytes: Uint8Array
): Promise<DriveLedgerFile> {
  const token = await requireToken();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const res = await handleDriveResponse(
    await fetch(
      `${DRIVE_UPLOAD_API}/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,modifiedTime,size,parents`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/x-sqlite3',
        },
        body: copy,
      }
    ),
    'Failed to update ledger file in Google Drive.'
  );

  return (await res.json()) as DriveLedgerFile;
}

export async function downloadDriveLedgerFile(fileId: string): Promise<Uint8Array> {
  const token = await requireToken();
  const res = await handleDriveResponse(
    await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }),
    'Failed to download ledger file from Google Drive.'
  );

  const buffer = await res.arrayBuffer();
  return new Uint8Array(buffer);
}

export async function deleteDriveLedgerFile(fileId: string): Promise<void> {
  const token = await requireToken();
  await handleDriveResponse(
    await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }),
    'Failed to delete ledger file from Google Drive.'
  );
}
