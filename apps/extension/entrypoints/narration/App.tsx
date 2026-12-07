import { useEffect, useState } from 'react';

import ReaderNarration from '../../components/ReaderNarration';
import { getSelectionNarration } from '../../services/ttsSession';

export default function App() {
  const [article, setArticle] = useState<HTMLElement | null>(null);
  const [text, setText] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('id') ?? '';
    void getSelectionNarration(id).then((session) => {
      if (!session) {
        setError('This selected-text narration is missing or expired.');
        return;
      }
      setText(session.text);
      setSourceUrl(session.sourceUrl);
    }).catch(() => setError('Selected text could not be loaded.'));
  }, []);

  if (error) return <main className="reader-state"><h1>Narration unavailable</h1><p>{error}</p></main>;
  if (!text) return <main className="reader-state"><h1>LexiWeb Narration</h1><p>Preparing selected text…</p></main>;
  return (
    <div className="reader-page selection-narration-page">
      <header className="reader-toolbar">
        <span className="reader-brand"><span>L.</span> LexiWeb Narration</span>
        <div className="toolbar-actions">
          <ReaderNarration article={article} articleTitle="Selected text" autoStart narrationMode="selection" />
          {sourceUrl && <a href={sourceUrl} target="_blank" rel="noopener noreferrer">Open source</a>}
        </div>
      </header>
      <main className="reader-main selection-narration-main">
        <article ref={setArticle} className="reader-article">
          {text.split(/\n+/).filter((paragraph) => paragraph.trim()).map((paragraph, index) => (
            <p key={`${index}:${paragraph.slice(0, 24)}`}>{paragraph}</p>
          ))}
        </article>
      </main>
    </div>
  );
}
