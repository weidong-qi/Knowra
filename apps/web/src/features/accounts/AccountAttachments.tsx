import { useEffect, useRef, useState } from 'react';
import type { Attachment } from '@study-accelerator/web-core';
import { Button } from '../../components/ui';
import { downloadBlob } from '../../browser/downloadFile';
import { buildAttachmentContentUrl, readAttachmentFile } from '../editor/attachmentFiles';
import type { WorkspaceRequest } from './AccountNotes';

interface Props {
  noteId: string;
  request: WorkspaceRequest;
  readFile(path: string): Promise<Blob>;
}

export function AccountAttachments({ noteId, request, readFile }: Props) {
  const root = '/api/storage/attachments';
  const [files, setFiles] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    let current = true;
    mounted.current = true;
    request<Attachment[]>(root + '?noteId=' + encodeURIComponent(noteId))
      .then(list => {
        if (current) setFiles(list);
      })
      .catch((e: Error) => {
        if (current) setError(e.message);
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
      mounted.current = false;
    };
  }, [noteId, request]);

  async function act(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  async function upload(file: File) {
    const input = await readAttachmentFile(noteId, file);
    if (!mounted.current) return;
    const saved = await request<Attachment>(root, 'POST', input);
    if (mounted.current) setFiles(list => [saved, ...list]);
  }
  async function download(file: Attachment) {
    const blob = await readFile(buildAttachmentContentUrl(file.id));
    if (mounted.current) downloadBlob(file.fileName, blob);
  }
  return (
    <section aria-label="笔记附件">
      <label>
        上传附件{' '}
        <input
          type="file"
          disabled={busy}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void act(() => upload(file));
          }}
        />
      </label>
      {files.length > 0 && (
        <ul>
          {files.map(file => (
            <li key={file.id}>
              <Button type="button" variant="ghost" isDisabled={busy} onPress={() => void act(() => download(file))}>
                下载 {file.fileName}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
