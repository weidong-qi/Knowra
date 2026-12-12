import { AccountAttachments } from './AccountAttachments';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, SegmentedButton, SegmentedControl, TextAreaField, TextField } from '../../components/ui';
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
const noteFields = [
  { key: 'title', label: '标题' },
  { key: 'rawMarkdown', label: '正文' }
] as const;
type NoteField = (typeof noteFields)[number]['key'];
type ConflictChoice = 'draft' | 'server';
interface NoteConflict {
  latest?: Note;
  choices?: Partial<Record<NoteField, ConflictChoice>>;
}
export type WorkspaceRequest = <T>(
  path: string,
  method?: string,
  body?: object,
  headers?: Record<string, string>
) => Promise<T>;

export function AccountNotes({
  request,
  readFile,
  sidebarOpen,
  revision
}: {
  sidebarOpen: boolean;
  revision: string;
  request: WorkspaceRequest;
  readFile: (path: string) => Promise<Blob>;
}) {
  const [notes, setNotes] = useState<Pick<Note, 'id' | 'title'>[]>([]);
  const [selected, setSelected] = useState<Note | null>(null);
  const [title, setTitle] = useState('');
  const [markdown, setMarkdown] = useState('');
  const [editing, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const loading = editing || loadingList;
  const [conflict, setConflict] = useState<NoteConflict | null>(null);
  const [attempt, retry] = useState(0);
  const [drafts, setDrafts] = useState(() => new Map<string | null, Draft>());
  const dirty = title !== (selected?.title ?? '') || markdown !== (selected?.rawMarkdown ?? '');
  const latest = conflict?.latest;
  const draftValues = { title, rawMarkdown: markdown };
  const conflictingFields = noteFields.filter(
    ({ key }) =>
      latest &&
      selected &&
      draftValues[key] !== selected[key] &&
      latest[key] !== selected[key] &&
      draftValues[key] !== latest[key]
  );
  const needsChoice = conflictingFields.some(({ key }) => !conflict?.choices?.[key]);
  const endpoint = '/api/knowledge/notes';
  useEffect(() => {
    let active = true;
    request<Note[]>(endpoint)
      .then(list => {
        if (active) setNotes(list);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, [request, attempt, revision]);
  function edit(note: Note | null) {
    setSelected(note);
    setTitle(note?.title ?? '');
    setMarkdown(note?.rawMarkdown ?? '');
    setConflict(null);
  }
  function changeDraft(field: NoteField, value: string) {
    if (field === 'title') setTitle(value);
    else setMarkdown(value);
    setConflict(current =>
      current?.choices?.[field] ? { ...current, choices: { ...current.choices, [field]: undefined } } : current
    );
  }
  function applyMerge() {
    if (!latest || !selected || needsChoice) return;
    const merged = (field: NoteField) =>
      draftValues[field] === selected[field] || conflict?.choices?.[field] === 'server'
        ? latest[field]
        : draftValues[field];
    setTitle(merged('title'));
    setMarkdown(merged('rawMarkdown'));
    setSelected(latest);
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
    <section className={styles.notes} data-sidebar-open={sidebarOpen} aria-label="个人笔记">
      <div className={styles.list} hidden={!sidebarOpen}>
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
        <TextField
          label="笔记标题"
          isRequired
          value={title}
          onChange={value => changeDraft('title', value)}
          isDisabled={loading}
        />
        <TextAreaField
          label="正文"
          rows={10}
          value={markdown}
          onChange={value => changeDraft('rawMarkdown', value)}
          isDisabled={loading}
        />
        <Button type="submit" variant="primary" isDisabled={loading || !!conflict || !title.trim()}>
          保存笔记
        </Button>
        {selected && (
          <AccountAttachments key={selected.id} noteId={selected.id} request={request} readFile={readFile} />
        )}
        {dirty && <p role="status">有未保存的修改</p>}
        {conflict && (
          <div className={styles.conflict}>
            <p role="alert">服务器上的笔记已有更新。请核对并合并后再保存。</p>
            {latest ? (
              <section aria-label="服务器最新版" className={styles.conflict}>
                <h3>服务器最新版</h3>
                <TextField label="服务器标题" value={latest.title} isReadOnly />
                <TextAreaField label="服务器正文" value={latest.rawMarkdown} rows={6} isReadOnly />
                {conflictingFields.map(({ key, label }) => (
                  <div key={key}>
                    <p>{label}在两处都已修改</p>
                    <SegmentedControl aria-label={`${label}冲突处理`} density="compact">
                      {(['draft', 'server'] as const).map(choice => (
                        <SegmentedButton
                          key={choice}
                          isDisabled={loading}
                          aria-pressed={conflict.choices?.[key] === choice}
                          onPress={() =>
                            setConflict(
                              current => current && { ...current, choices: { ...current.choices, [key]: choice } }
                            )
                          }
                        >
                          {choice === 'draft' ? '保留草稿' : '采用服务器版本'}
                        </SegmentedButton>
                      ))}
                    </SegmentedControl>
                  </div>
                ))}
                <Button isDisabled={loading || needsChoice} onPress={applyMerge}>
                  合并到草稿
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
