import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bold,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Save,
  Underline,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { extractFriendlyFirestoreMessage } from '../lib/firebase';
import { MAX_EDITOR_HTML_LENGTH, sanitizeRichHtml } from '../lib/validation';
import { getDocumentById, getDocumentContent, saveEditorDocument } from '../lib/vaultService';

export function EditorPage() {
  const [searchParams] = useSearchParams();
  const docId = searchParams.get('id') || undefined;
  const navigate = useNavigate();
  const { profile, firebaseUser } = useAuth();
  const editorRef = useRef<HTMLDivElement | null>(null);

  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(Boolean(docId));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [charCount, setCharCount] = useState(0);

  useEffect(() => {
    if (!docId || !firebaseUser) return;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const [meta, content] = await Promise.all([
          getDocumentById(docId),
          getDocumentContent(docId),
        ]);
        if (cancelled) return;
        if (!meta || meta.ownerId !== firebaseUser.uid) {
          setError('Documento não encontrado ou sem permissão para edição.');
          return;
        }
        setTitle(meta.title);
        if (editorRef.current && content) {
          const safe = sanitizeRichHtml(content.contentHtml);
          editorRef.current.innerHTML = safe;
          setCharCount(safe.length);
        }
      } catch (err) {
        if (!cancelled) setError(extractFriendlyFirestoreMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [docId, firebaseUser]);

  const applyFormat = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    if (editorRef.current) {
      setCharCount(editorRef.current.innerHTML.length);
    }
  };

  const handleSave = async () => {
    if (!profile) return;
    setError(null);
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Informe um título para o documento.');
      return;
    }
    const rawHtml = editorRef.current?.innerHTML || '';
    if (rawHtml.length > MAX_EDITOR_HTML_LENGTH) {
      setError('O texto ultrapassa o limite máximo permitido.');
      return;
    }
    setSaving(true);
    try {
      const savedId = await saveEditorDocument({
        docId,
        title: trimmedTitle,
        rawHtml,
        ownerProfile: profile,
      });
      navigate(`/documents/${savedId}`);
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <Link
            to="/documents"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52606d] hover:text-[#2c3e50] mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Voltar para Meus Documentos
          </Link>
          <h1 className="text-2xl font-bold text-[#2c3e50]">
            {docId ? 'Editar Documento Digital' : 'Novo Documento / Nota Digital'}
          </h1>
        </div>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || loading}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
        >
          <Save className="w-4 h-4" aria-hidden="true" />
          {saving ? 'Salvando...' : 'Salvar no Cofre'}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md"
        >
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200">
          <label htmlFor="editor-title" className="block text-xs font-medium text-[#52606d] mb-1">
            Título do documento
          </label>
          <input
            id="editor-title"
            type="text"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ex.: Contrato, instruções ou informações importantes"
            className="w-full px-3.5 py-2.5 text-base font-semibold text-[#2c3e50] border border-slate-300 rounded-md focus:border-[#2563eb] focus:outline-none"
          />
        </div>

        {/* Barra de formatação leve em React */}
        <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1">
          <button
            type="button"
            title="Negrito"
            aria-label="Negrito"
            onClick={() => applyFormat('bold')}
            className="p-2 rounded text-[#2c3e50] hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <Bold className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Itálico"
            aria-label="Itálico"
            onClick={() => applyFormat('italic')}
            className="p-2 rounded text-[#2c3e50] hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <Italic className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Sublinhado"
            aria-label="Sublinhado"
            onClick={() => applyFormat('underline')}
            className="p-2 rounded text-[#2c3e50] hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <Underline className="w-4 h-4" aria-hidden="true" />
          </button>
          <div className="w-px h-5 bg-slate-300 mx-1" aria-hidden="true" />
          <button
            type="button"
            title="Subtítulo"
            aria-label="Subtítulo"
            onClick={() => applyFormat('formatBlock', '<h2>')}
            className="p-2 rounded text-[#2c3e50] hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <Heading2 className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Lista com marcadores"
            aria-label="Lista com marcadores"
            onClick={() => applyFormat('insertUnorderedList')}
            className="p-2 rounded text-[#2c3e50] hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <List className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Lista numerada"
            aria-label="Lista numerada"
            onClick={() => applyFormat('insertOrderedList')}
            className="p-2 rounded text-[#2c3e50] hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <ListOrdered className="w-4 h-4" aria-hidden="true" />
          </button>
          <span className="ml-auto text-xs text-[#52606d] tabular-nums">
            {charCount.toLocaleString('pt-BR')} / {MAX_EDITOR_HTML_LENGTH.toLocaleString('pt-BR')}
          </span>
        </div>

        <div
          ref={editorRef}
          contentEditable={!loading}
          suppressContentEditableWarning
          onInput={(e) => setCharCount((e.currentTarget as HTMLDivElement).innerHTML.length)}
          data-placeholder="Escreva aqui seu documento digital, orientações ou informações importantes..."
          className="vault-prose min-h-[360px] p-6 focus:outline-none text-sm sm:text-base"
        />
      </div>
    </div>
  );
}
