const path = require('path');
const express = require('express');
const DiffMatchPatch = require('diff-match-patch');
const { createClient } = require('@supabase/supabase-js');

const { SUPABASE_URL, SUPABASE_SECRET_KEY, PORT = 3000 } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error('Set SUPABASE_URL and SUPABASE_SECRET_KEY');
  process.exit(1);
}
const db = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const dmp = new DiffMatchPatch();
const MAX = 200000;
const app = express();
app.use(express.json({ limit: '2mb' }));

const clean = n => String(n || '').replace(/^\/+|\/+$/g, '').toLowerCase();
const validName = n => n.length > 0 && n.length <= 200;

async function read(name) {
  const { data, error } = await db.from('pads').select('content, version').eq('name', name).maybeSingle();
  if (error) throw error;
  return data || { content: '', version: 0 };
}

// Apply this writer's edits (base -> content) on top of what is stored now.
function merge(base, content, current) {
  if (current === base) return content;
  const [merged, ok] = dmp.patch_apply(dmp.patch_make(base, content), current);
  return ok.every(Boolean) ? merged : `${current}\n\n--- conflicting copy ---\n${content}`;
}

app.get('/api/pad', async (req, res) => {
  const name = clean(req.query.name);
  if (!validName(name)) return res.status(400).json({ error: 'Bad name' });
  res.set('Cache-Control', 'no-store').json(await read(name));
});

app.put('/api/pad', async (req, res) => {
  const { base, content } = req.body || {};
  const name = clean(req.body?.name);
  if (!validName(name) || typeof base !== 'string' || typeof content !== 'string')
    return res.status(400).json({ error: 'Bad request' });

  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await read(name);
    const next = { content: merge(base, content, cur.content), version: cur.version + 1 };
    if (next.content.length > MAX) return res.status(413).json({ error: 'Pad is full' });

    if (cur.version === 0) {
      const { error } = await db.from('pads').insert({ name, ...next });
      if (!error) return res.json(next);
      if (error.code !== '23505') throw error; // 23505: someone else created it first
    } else {
      const { data, error } = await db.from('pads')
        .update({ ...next, updated_at: new Date().toISOString() })
        .eq('name', name).eq('version', cur.version).select('version');
      if (error) throw error;
      if (data.length) return res.json(next);
    }
  }
  res.status(409).json({ error: 'Busy, try again' });
});

app.get('/healthz', (req, res) => res.send('ok'));
app.get('/{*path}', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: 'Server error' });
});
app.listen(PORT, () => console.log(`Running on port ${PORT}`));
