import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  ExternalLink,
  FolderOpen,
  LogOut,
  RefreshCw,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import {
  createDriveLedgerFile,
  deleteDriveLedgerFile,
  downloadDriveLedgerFile,
  DriveAuthExpiredError,
  listDriveLedgerFiles,
  updateDriveLedgerFile,
  type DriveLedgerFile,
} from '../services/googleDriveSync';
import { GoogleSignInButton } from './GoogleSignInButton';

export interface LinkedDriveFileMeta {
  id: string;
  name: string;
  modifiedTime: string;
}

interface GoogleDriveSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  hasToken: boolean;
  isSigningIn: boolean;
  onSignIn: () => Promise<{ ok: boolean; error?: string }>;
  onSignOut: () => Promise<void>;
  onTokenExpired: () => void;
  currentDbFileName: string;
  currentTxCount: number;
  currentPayeeCount: number;
  currentCategoryCount: number;
  linkedDriveFile: LinkedDriveFileMeta | null;
  hasUnsyncedChanges: boolean;
  exportCurrentDbBytes: () => Uint8Array | null;
  onLoadBytesFromDrive: (bytes: Uint8Array, file: DriveLedgerFile) => Promise<void>;
  onDriveFileSynced: (file: DriveLedgerFile) => void;
  onDriveFileDeleted: (fileId: string) => void;
  onNotice: (type: 'error' | 'success', text: string) => void;
}

type PendingConfirmation =
  | {
      type: 'update';
      file: DriveLedgerFile | LinkedDriveFileMeta;
    }
  | {
      type: 'delete';
      file: DriveLedgerFile;
    }
  | {
      type: 'load_overwrite_local';
      file: DriveLedgerFile;
    };

function formatBytes(raw?: string): string {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function extractGoogleConsoleActivationUrl(message: string): string | null {
  const match =
    /https:\/\/console\.(?:developers|cloud)\.google\.com\/apis\/api\/drive\.googleapis\.com\/[^\s"'<>]+/i.exec(
      message
    );
  return match ? match[0] : null;
}

export const GoogleDriveSyncModal: React.FC<GoogleDriveSyncModalProps> = ({
  isOpen,
  onClose,
  user,
  hasToken,
  isSigningIn,
  onSignIn,
  onSignOut,
  onTokenExpired,
  currentDbFileName,
  currentTxCount,
  currentPayeeCount,
  currentCategoryCount,
  linkedDriveFile,
  hasUnsyncedChanges,
  exportCurrentDbBytes,
  onLoadBytesFromDrive,
  onDriveFileSynced,
  onDriveFileDeleted,
  onNotice,
}) => {
  const [driveFiles, setDriveFiles] = useState<DriveLedgerFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [newFileName, setNewFileName] = useState(currentDbFileName || 'Meridian_Ledger.db');
  const [modalError, setModalError] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);

  useEffect(() => {
    if (isOpen) {
      setNewFileName(currentDbFileName || 'Meridian_Ledger.db');
      setModalError(null);
      setPendingConfirm(null);
    }
  }, [isOpen, currentDbFileName]);

  const refreshFiles = useCallback(async () => {
    if (!hasToken) return;
    setLoadingFiles(true);
    setModalError(null);
    try {
      const files = await listDriveLedgerFiles();
      setDriveFiles(files);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onTokenExpired();
      }
      setModalError(err instanceof Error ? err.message : 'Unable to list Google Drive files.');
    } finally {
      setLoadingFiles(false);
    }
  }, [hasToken, onTokenExpired]);

  useEffect(() => {
    if (isOpen && hasToken) {
      void refreshFiles();
    }
  }, [isOpen, hasToken, refreshFiles]);

  if (!isOpen) return null;

  const handleSaveNewToDrive = async () => {
    const bytes = exportCurrentDbBytes();
    if (!bytes) {
      setModalError('No active ledger database is loaded.');
      return;
    }
    const targetName = newFileName.trim() || 'Meridian_Ledger.db';
    setBusyAction('create');
    setModalError(null);
    try {
      const created = await createDriveLedgerFile(targetName, bytes);
      onDriveFileSynced(created);
      onNotice('success', `Saved "${created.name}" to Google Drive (My Drive / Meridian Ledger).`);
      await refreshFiles();
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onTokenExpired();
      }
      setModalError(err instanceof Error ? err.message : 'Failed to save file to Google Drive.');
    } finally {
      setBusyAction(null);
    }
  };

  const executeUpdateDriveFile = async (file: DriveLedgerFile | LinkedDriveFileMeta) => {
    const bytes = exportCurrentDbBytes();
    if (!bytes) {
      setModalError('No active ledger database is loaded.');
      return;
    }
    setBusyAction(`update:${file.id}`);
    setModalError(null);
    try {
      const updated = await updateDriveLedgerFile(file.id, bytes);
      onDriveFileSynced(updated);
      setPendingConfirm(null);
      onNotice('success', `Updated "${updated.name}" in Google Drive.`);
      await refreshFiles();
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onTokenExpired();
      }
      setModalError(err instanceof Error ? err.message : 'Failed to update file in Google Drive.');
    } finally {
      setBusyAction(null);
    }
  };

  const executeLoadFromDrive = async (file: DriveLedgerFile) => {
    setBusyAction(`load:${file.id}`);
    setModalError(null);
    try {
      const bytes = await downloadDriveLedgerFile(file.id);
      await onLoadBytesFromDrive(bytes, file);
      setPendingConfirm(null);
      onClose();
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onTokenExpired();
      }
      setModalError(err instanceof Error ? err.message : 'Failed to download ledger from Google Drive.');
    } finally {
      setBusyAction(null);
    }
  };

  const executeDeleteFromDrive = async (file: DriveLedgerFile) => {
    setBusyAction(`delete:${file.id}`);
    setModalError(null);
    try {
      await deleteDriveLedgerFile(file.id);
      onDriveFileDeleted(file.id);
      setPendingConfirm(null);
      onNotice('success', `Deleted "${file.name}" from Google Drive.`);
      await refreshFiles();
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onTokenExpired();
      }
      setModalError(err instanceof Error ? err.message : 'Failed to delete file from Google Drive.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-sync-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-900 px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600/20 text-teal-300">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h2 id="drive-sync-modal-title" className="text-base font-bold">
                Google Drive Ledger Sync
              </h2>
              <p className="text-xs text-slate-300">
                Store your SQLite ledger in Google Drive to use it across desktop, iPhone, and Android.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Close Google Drive Sync"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {modalError && (() => {
            const activationUrl = extractGoogleConsoleActivationUrl(modalError);
            if (activationUrl) {
              return (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="font-bold text-slate-900">
                        Enable Google Drive API Once in Your Google Cloud Project
                      </div>
                      <p className="text-slate-700">
                        Your Google account is signed in, but the Google Drive API is not turned on yet for this project. Open the link below, click <strong>Enable</strong>, wait ~30 seconds, then click <strong>Retry</strong>.
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <a
                          href={activationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                        >
                          <span>Enable Google Drive API</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                        {hasToken && (
                          <button
                            type="button"
                            onClick={() => {
                              void refreshFiles();
                            }}
                            disabled={loadingFiles}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
                            <span>Retry</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            }
            return (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{modalError}</span>
              </div>
            );
          })()}

          {/* Mandatory Explicit Confirmation Dialog */}
          {pendingConfirm && (
            <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 shadow-xs">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-slate-900">
                    {pendingConfirm.type === 'update'
                      ? `Update "${pendingConfirm.file.name}" in Google Drive?`
                      : pendingConfirm.type === 'delete'
                        ? `Delete "${pendingConfirm.file.name}" from Google Drive?`
                        : `Replace local ledger with "${pendingConfirm.file.name}" from Google Drive?`}
                  </h3>
                  <p className="mt-1 text-xs text-slate-700">
                    {pendingConfirm.type === 'update' && (
                      <>
                        This will overwrite the contents of <strong>{pendingConfirm.file.name}</strong> in your Google Drive with your current local ledger ({currentTxCount} transactions, {currentPayeeCount} payees, {currentCategoryCount} categories).
                      </>
                    )}
                    {pendingConfirm.type === 'delete' && (
                      <>
                        This will permanently delete <strong>{pendingConfirm.file.name}</strong> (last modified {formatDateTime(pendingConfirm.file.modifiedTime)}) from your Google Drive. This action cannot be undone.
                      </>
                    )}
                    {pendingConfirm.type === 'load_overwrite_local' && (
                      <>
                        You have local edits that have not been synced to Google Drive yet. Loading <strong>{pendingConfirm.file.name}</strong> from Google Drive will replace the unsynced local ledger on this device.
                      </>
                    )}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => {
                        if (pendingConfirm.type === 'update') {
                          void executeUpdateDriveFile(pendingConfirm.file);
                        } else if (pendingConfirm.type === 'delete') {
                          void executeDeleteFromDrive(pendingConfirm.file);
                        } else {
                          void executeLoadFromDrive(pendingConfirm.file);
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-60 ${
                        pendingConfirm.type === 'delete'
                          ? 'bg-red-600 hover:bg-red-700'
                          : 'bg-slate-900 hover:bg-slate-800'
                      }`}
                    >
                      {pendingConfirm.type === 'update'
                        ? busyAction
                          ? 'Updating Drive...'
                          : 'Confirm & Update Drive'
                        : pendingConfirm.type === 'delete'
                          ? busyAction
                            ? 'Deleting...'
                            : 'Confirm Delete'
                          : busyAction
                            ? 'Loading...'
                            : 'Confirm & Load from Drive'}
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => setPendingConfirm(null)}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Auth Section */}
          {!hasToken ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center">
              <Cloud className="mx-auto h-9 w-9 text-teal-700" />
              <h3 className="mt-2.5 text-sm font-bold text-slate-900">
                {user ? 'Reconnect Google Drive for This Session' : 'Sign in to Connect Google Drive'}
              </h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-600">
                {user?.email
                  ? `Signed in as ${user.email}. Click below to grant temporary Drive session access for Meridian Ledger files.`
                  : 'With your permission, Meridian Ledger creates a "Meridian Ledger" folder in your Google Drive and syncs only the ledger files you save or open with this app.'}
              </p>
              <div className="mt-4 flex justify-center">
                <GoogleSignInButton
                  onClick={() => {
                    setModalError(null);
                    void onSignIn().then((res) => {
                      if (!res.ok && res.error) {
                        setModalError(res.error);
                      }
                    });
                  }}
                  disabled={isSigningIn}
                  label={isSigningIn ? 'Connecting...' : 'Sign in with Google'}
                />
              </div>
              <p className="mx-auto mt-3 max-w-md text-[11px] text-slate-500">
                When Google shows the permission screen, make sure the Google Drive access checkbox is checked so your ledger files can sync.
              </p>
            </div>
          ) : (
            <>
              {/* Account Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs text-emerald-950">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>
                    Connected to Google Drive
                    {user?.email ? (
                      <>
                        {' '}
                        as <strong className="font-semibold">{user.email}</strong>
                      </>
                    ) : null}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void refreshFiles();
                    }}
                    disabled={loadingFiles}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingFiles ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void onSignOut();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <LogOut className="h-3 w-3" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>

              {/* Linked File Quick Sync */}
              {linkedDriveFile && (
                <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-3.5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900 truncate">
                          Linked Drive File: {linkedDriveFile.name}
                        </span>
                        {hasUnsyncedChanges ? (
                          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            Local edits pending sync
                          </span>
                        ) : (
                          <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                            Synced
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        Last synced: {formatDateTime(linkedDriveFile.modifiedTime)} · Current local ledger has {currentTxCount} tx
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        setPendingConfirm({
                          type: 'update',
                          file: linkedDriveFile,
                        })
                      }
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
                    >
                      <CloudUpload className="h-3.5 w-3.5" />
                      <span>Push Local Changes to Drive</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Save New Copy to Drive */}
              <div className="rounded-xl border border-slate-200 p-3.5">
                <div className="text-xs font-bold text-slate-900">
                  Save Current Ledger as a New File in Google Drive
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Creates a new SQLite file inside <strong>My Drive / Meridian Ledger</strong> ({currentTxCount} transactions).
                </p>
                <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={newFileName}
                    onChange={(e) => setNewFileName(e.target.value)}
                    placeholder="Meridian_Ledger.db"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => {
                      void handleSaveNewToDrive();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    <CloudUpload className="h-3.5 w-3.5" />
                    <span>{busyAction === 'create' ? 'Saving...' : 'Save New File to Drive'}</span>
                  </button>
                </div>
              </div>

              {/* Saved Drive Files List */}
              <div className="rounded-xl border border-slate-200">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                    <FolderOpen className="h-3.5 w-3.5 text-slate-500" />
                    <span>Meridian Ledger Files on Google Drive</span>
                  </div>
                  <span className="text-[11px] text-slate-500">{driveFiles.length} file(s)</span>
                </div>

                {loadingFiles ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Loading files from Google Drive...
                  </div>
                ) : driveFiles.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No Meridian Ledger files found in Google Drive yet. Save your current ledger above to start syncing across devices.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {driveFiles.map((file) => {
                      const isLinked = linkedDriveFile?.id === file.id;
                      return (
                        <div
                          key={file.id}
                          className={`flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between ${
                            isLinked ? 'bg-teal-50/40' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-slate-900 truncate">
                                {file.name}
                              </span>
                              {isLinked && (
                                <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                                  Active
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              Modified {formatDateTime(file.modifiedTime)} · {formatBytes(file.size)}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => {
                                if (hasUnsyncedChanges) {
                                  setPendingConfirm({ type: 'load_overwrite_local', file });
                                } else {
                                  void executeLoadFromDrive(file);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-teal-700/30 bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-60"
                            >
                              <CloudDownload className="h-3.5 w-3.5" />
                              <span>{busyAction === `load:${file.id}` ? 'Loading...' : 'Load'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => setPendingConfirm({ type: 'update', file })}
                              title="Overwrite this Drive file with your current local ledger"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                            >
                              <CloudUpload className="h-3.5 w-3.5 text-slate-500" />
                              <span>Overwrite</span>
                            </button>

                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => setPendingConfirm({ type: 'delete', file })}
                              title="Delete file from Google Drive"
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Cross-device phone tip */}
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
            <div>
              <strong className="text-slate-900">Using on iPhone &amp; Android:</strong> Save your ledger here to Google Drive, open Meridian Ledger on your phone and add it to your Home Screen, sign in with the same Google account, and tap <strong>Load</strong> to open your synced database.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
