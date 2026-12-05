import { useEffect, useState, type FormEvent } from 'react';
import { Button, TextAreaField, TextField } from '../../components/ui';
import { AccountRequestError } from './accountRequest';
import styles from './Accounts.module.css';

interface Note {
  id: string;
  title: string;
  rawMarkdown: string;
  updatedAt: string;
}
interface Draft {
  selected: Note | null;
  title: string;
  markdown: string;
}
export type WorkspaceRequest = <T>(path: string, method?: string, body?: object) => Promise<T>;

export function AccountNotes({ request }: { request: WorkspaceRequest }) {
  const [notes, setNotes] = useState<Pick<Note, 'id' | 'title'>[]>([]);
  const [selected, setSelected] = useState<Note | null>(null);
  const [title, setTitle] = useState('');
  const [markdown, setMarkdown] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<{ latest?: Note } | null>(null);
  const [attempt, retry] = useState(0);
  const [drafts, setDrafts] = useState(() => new Map<string | null, Draft>());
  const dirty = title !== (selected?.title ?? '') || markdown !== (selected?.rawMarkdown ?? '');
  const latest = conflict?.latest;
  const endpoint = '/api/knowledge/notes';
  useEffect(() => {
    let active = true;
    setLoading(true);
    request<Note[]>(endpoint)
      .then(list => {
        if (active) setNotes(list);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [request, attempt]);
  function edit(note: Note | null) {
    setSelected(note);
    setTitle(note?.title ?? '');
    setMarkdown(note?.rawMarkdown ?? '');
    setConflict(null);
  }
  function switchNote(note: Note | null) {
    const previousId = selected?.id ?? null;
    const nextId = note?.id ?? null;
    if (nextId === previousId && dirty) {
      if (note) setConflict(note.updatedAt === selected?.updatedAt ? null : { latest: note });
      return;
    }
    const draft = drafts.get(nextId);
    if (dirty || draft) {
      setDrafts(current => {
        const next = new Map(current);
        if (dirty) next.set(previousId, { selected, title, markdown });
        next.delete(nextId);
        return next;
      });
    }
    if (draft) {
      setSelected(draft.selected);
      setTitle(draft.title);
      setMarkdown(draft.markdown);
      setConflict(note && note.updatedAt !== draft.selected?.updatedAt ? { latest: note } : null);
    } else {
      edit(note);
    }
  }
  async function open(id: string) {
    setError('');
    setLoading(true);
    try {
      switchNote(await request<Note>(endpoint + '/' + encodeURIComponent(id)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (loading || conflict || !title.trim()) return;
    setError('');
    setLoading(true);
    try {
      const note = await request<Note>(
        selected ? endpoint + '/' + encodeURIComponent(selected.id) : endpoint,
        selected ? 'PATCH' : 'POST',
        { title, rawMarkdown: markdown, expectedUpdatedAt: selected?.updatedAt }
      );
      edit(note);
      setNotes(list => [note, ...list.filter(item => item.id !== note.id)]);
    } catch (e) {
      if (selected && e instanceof AccountRequestError && e.status === 409 && e.code === 'NOTE_UPDATE_CONFLICT') {
        setConflict({});
      } else {
        setError((e as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className={styles.notes} aria-label="个人笔记">
      <div className={styles.list}>
        <h2>我的笔记</h2>
        <Button
          onPress={() => {
            setError('');
            switchNote(null);
          }}
          isDisabled={loading}
        >
          新建笔记
        </Button>
        <ul>
          {notes.map(note => (
            <li key={note.id}>
              <Button variant="ghost" isDisabled={loading} onPress={() => void open(note.id)}>
                {drafts.has(note.id) ? note.title + '（草稿）' : note.title}
              </Button>
            </li>
          ))}
        </ul>
        {!notes.length && !loading && !error && <p>还没有笔记</p>}
      </div>
      <form onSubmit={save} className={styles.form}>
        <TextField label="笔记标题" isRequired value={title} onChange={setTitle} isDisabled={loading} />
        <TextAreaField label="正文" rows={10} value={markdown} onChange={setMarkdown} isDisabled={loading} />
        <Button type="submit" variant="primary" isDisabled={loading || !!conflict || !title.trim()}>
          保存笔记
        </Button>
        {dirty && <p role="status">有未保存的修改</p>}
        {conflict && (
          <div>
            <p role="alert">服务器上的笔记已有更新。请核对最新版后再保存当前草稿。</p>
            {latest ? (
              <section aria-label="服务器最新版">
                <h3>服务器最新版</h3>
                <TextField label="服务器标题" value={latest.title} isReadOnly />
                <TextAreaField label="服务器正文" value={latest.rawMarkdown} rows={6} isReadOnly />
                <Button
                  isDisabled={loading}
                  onPress={() => {
                    setSelected(latest);
                    setConflict(null);
                  }}
                >
                  确认此版本并保留草稿
                </Button>
              </section>
            ) : (
              <Button isDisabled={loading} onPress={() => selected && void open(selected.id)}>
                查看服务器最新版
              </Button>
            )}
          </div>
        )}
        {error && (
          <div role="alert">
            {error}{' '}
            <Button
              isDisabled={loading}
              onPress={() => {
                setError('');
                retry(value => value + 1);
              }}
            >
              重新读取列表
            </Button>
          </div>
        )}
      </form>
    </section>
  );
}
