/**
 * github-client.mjs — Pure-Node GitHub REST API client & deterministic PR commit builder
 * for hermetic Family Tree Studio private vaults.
 * Zero external npm dependencies (uses Node 22 native fetch).
 */

function slugify(s, fallback = 'item') {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36) || fallback;
}

function cleanId(pid) {
  return String(pid || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * Pure deterministic converter: turns a user's Draft Basket into individual merge-safe
 * sidecar file commits + a clean human-readable Pull Request summary!
 */
export function buildPrPlanFromDraft(draft = {}, contributor = { name: 'Family Member', email: 'member@example.com' }) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const userSlug = slugify(contributor.name || contributor.email.split('@')[0], 'member');
  const branchName = `contrib/${userSlug}-${ts}`;
  const commits = [];
  const summaryRows = [];

  // 1. Individual story sidecars
  for (const [pid, list] of Object.entries(draft.stories || {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    const cid = cleanId(pid);
    const path = `stories/${cid}-${ts}.json`;
    const payload = { [pid]: list.map(({ _draft, ...rest }) => rest) };
    commits.push({
      path,
      kind: 'stories',
      contentUtf8: JSON.stringify(payload, null, 2) + '\n',
      message: `story(${pid}): add ${list.length} memory/memories by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    for (const s of list) {
      summaryRows.push(`| Story | \`${pid}\` | **${s.title || 'Memory'}** (${s.date || 'undated'}) |`);
    }
  }

  // 2. Individual fact/event & preferred-name/nickname patches
  for (const [pid, patch] of Object.entries(draft.patches || {})) {
    const events = Array.isArray(patch?.events) ? patch.events : [];
    const hasPref = typeof patch?.preferredName === 'string' && patch.preferredName.trim().length > 0;
    const nicks = Array.isArray(patch?.nicknames) ? patch.nicknames.map(s => String(s || '').trim()).filter(Boolean) : [];
    if (events.length === 0 && !hasPref && nicks.length === 0) continue;

    const cid = cleanId(pid);
    const path = `patches/${cid}-${ts}.json`;
    const personPatch = {};
    if (hasPref) personPatch.preferredName = patch.preferredName.trim();
    if (nicks.length > 0) personPatch.nicknames = Array.from(new Set(nicks));
    if (events.length > 0) personPatch.events = events;
    const payload = { [pid]: personPatch };

    const msgParts = [];
    if (hasPref || nicks.length > 0) msgParts.push('update preferred name / nickname');
    if (events.length > 0) msgParts.push(`add ${events.length} life event(s)`);
    commits.push({
      path,
      kind: 'patches',
      contentUtf8: JSON.stringify(payload, null, 2) + '\n',
      message: `patch(${pid}): ${msgParts.join(' & ')} by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    if (hasPref || nicks.length > 0) {
      const desc = [
        hasPref ? `Goes by **${personPatch.preferredName}**` : '',
        nicks.length > 0 ? `AKA: ${personPatch.nicknames.join(', ')}` : '',
      ].filter(Boolean).join(' · ');
      summaryRows.push(`| Preferred Name | \`${pid}\` | ${desc} |`);
    }
    for (const ev of events) {
      summaryRows.push(`| Fact / Event | \`${pid}\` | ${ev.label || ev.tag}: ${ev.value || ''} ${ev.date || ''} ${ev.place || ''} |`);
    }
  }

  // 3. Family pets (with optional pet photo stored in media/pets/)
  const pets = Array.isArray(draft.pets) ? draft.pets : [];
  if (pets.length > 0) {
    const path = `pets/pets-${ts}.json`;
    const cleaned = [];
    for (let i = 0; i < pets.length; i++) {
      const { _draft, photoDataUrl, photoUrl, ...rest } = pets[i] || {};
      let photoPath = rest.photoPath || '';
      if (photoDataUrl) {
        const pm = String(photoDataUrl).match(/^data:image\/(\w+);base64,(.+)$/);
        if (pm) {
          const ext = pm[1] === 'png' ? 'png' : 'jpg';
          const pSlug = slugify(rest.name || `pet-${i + 1}`, `pet-${i + 1}`);
          photoPath = `media/pets/${pSlug}-${ts}.${ext}`;
          commits.push({
            path: photoPath,
            kind: 'documents',
            contentBase64: pm[2],
            message: `media(pet): add photo for ${rest.name || 'family pet'} by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
          });
        }
      }
      cleaned.push({ ...rest, ...(photoPath ? { photoPath } : {}) });
    }
    commits.push({
      path,
      kind: 'pets',
      contentUtf8: JSON.stringify(cleaned, null, 2) + '\n',
      message: `pets: add ${pets.length} family pet(s) by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    for (const pt of cleaned) {
      summaryRows.push(`| Family Pet 🐾 | \`${(pt.owners || []).join(', ')}\` | **${pt.name}** (${pt.species || 'Pet'})${pt.photoPath ? ` · Photo: \`${pt.photoPath}\`` : ''} |`);
    }
  }

  // 4. Portraits (base64 JPEG/PNG data-URLs stored cleanly in media/portraits/)
  const portraitPaths = {};
  for (const [pid, dataUrl] of Object.entries(draft.portraits || {})) {
    const m = String(dataUrl || '').match(/^data:image\/(\w+);base64,(.+)$/);
    if (!m) continue;
    const ext = m[1] === 'png' ? 'png' : 'jpg';
    const path = `media/portraits/${cleanId(pid)}.${ext}`;
    portraitPaths[pid] = path;
    commits.push({
      path,
      kind: 'portraits',
      contentBase64: m[2],
      message: `media(${pid}): update portrait photo by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    summaryRows.push(`| Portrait | \`${pid}\` | Updated portrait (\`${path}\`) |`);
  }

  // 5. Saved Animated Trips (trips/*.json sidecars)
  const trips = Array.isArray(draft.trips) ? draft.trips : [];
  for (const trip of trips) {
    const tSlug = slugify(trip.title || trip.id, 'trip');
    const path = `trips/${tSlug}-${ts}.json`;
    commits.push({
      path,
      kind: 'trips',
      contentUtf8: JSON.stringify(trip, null, 2) + '\n',
      message: `trip: add "${trip.title || 'Family Trip'}" (${(trip.stops || []).length} stops) by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    summaryRows.push(`| Animated Trip 🗺️ | — | **${trip.title || 'Family Trip'}** (${(trip.stops || []).length} stops) |`);
  }

  // 6. Works, Publications, Citations & Awards (with optional PDF/image copy stored in media/documents/)
  for (const [pid, list] of Object.entries(draft.works || {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    const cid = cleanId(pid);
    const cleanedItems = [];
    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      if (!raw || !raw.title) continue;
      const { _draft, documentDataUrl, documentUrl, ...rest } = raw;
      let docPath = rest.documentPath || '';
      if (documentDataUrl) {
        const dm = String(documentDataUrl).match(/^data:([a-z0-9.+\/-]+);base64,(.+)$/i);
        if (dm) {
          const mime = dm[1].toLowerCase();
          const ext = mime.includes('pdf') ? 'pdf' : mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('svg') ? 'svg' : 'jpg';
          const dSlug = slugify(rest.title, `doc-${i + 1}`);
          docPath = `media/documents/${cid}-${dSlug}-${ts}.${ext}`;
          commits.push({
            path: docPath,
            kind: 'documents',
            contentBase64: dm[2],
            message: `doc(${pid}): store copy of "${rest.title}" by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
          });
        }
      }
      const item = {
        ...rest,
        ...(docPath ? { documentPath: docPath } : {}),
      };
      cleanedItems.push(item);
      summaryRows.push(`| ${item.kind || 'Publication / Award'} | \`${pid}\` | **${item.title}**${item.year ? ` (${item.year})` : ''}${docPath ? ` · Copy: \`${docPath}\`` : ''} |`);
    }
    if (cleanedItems.length > 0) {
      const path = `works/${cid}-${ts}.json`;
      commits.push({
        path,
        kind: 'works',
        contentUtf8: JSON.stringify({ [pid]: cleanedItems }, null, 2) + '\n',
        message: `works(${pid}): add ${cleanedItems.length} publication/award entry by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
      });
    }
  }

  const prTitle = `Family contribution from ${contributor.name} (${commits.length} update${commits.length === 1 ? '' : 's'})`;
  const prBody = [
    `Submitted from **Family Tree Studio** by **${contributor.name}** (\`${contributor.email}\`).`,
    '',
    '| Type | Person | Summary |',
    '| :--- | :--- | :--- |',
    ...summaryRows,
    '',
    '_Every incremental change was committed separately for transparent review. Merge to publish to the family archive._',
  ].join('\n');

  return { branchName, commits, portraitPaths, prTitle, prBody };
}

export function createGitHubClient({ token, apiBase = 'https://api.github.com', fetcher = fetch } = {}) {
  const rawCache = new Map();
  let rawCacheBytes = 0;
  const RAW_CACHE_TTL_MS = 60_000;
  const RAW_CACHE_MAX_ENTRIES = 150;
  const RAW_CACHE_MAX_BYTES = 28 * 1024 * 1024;

  const invalidateCacheForRepo = (repo) => {
    const prefix = `${repo}::`;
    for (const [k, v] of rawCache.entries()) {
      if (k.startsWith(prefix)) {
        rawCacheBytes -= v.buffer.length;
        rawCache.delete(k);
      }
    }
  };

  const headers = (extra = {}) => ({
    Accept: 'application/vnd.github+json',
    'User-Agent': 'family-tree-studio-bridge/3.0',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  });

  async function ghJson(path, opts = {}) {
    const res = await fetcher(`${apiBase}${path}`, {
      ...opts,
      headers: headers(opts.headers),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`GitHub API ${res.status}: ${text.slice(0, 240)}`);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  const inferMimeTypeFromPath = (filePath, upstream = '') => {
    const ext = String(filePath || '').toLowerCase().split('?')[0].split('.').pop();
    const byExt = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      gif: 'image/gif',
      svg: 'image/svg+xml',
      pdf: 'application/pdf',
      json: 'application/json; charset=utf-8',
      ged: 'text/plain; charset=utf-8',
      gedcom: 'text/plain; charset=utf-8',
      txt: 'text/plain; charset=utf-8',
      md: 'text/markdown; charset=utf-8',
      csv: 'text/csv; charset=utf-8',
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
      webm: 'audio/webm',
    };
    if (byExt[ext]) return byExt[ext];
    const cleanUpstream = String(upstream || '').trim();
    if (cleanUpstream && !cleanUpstream.toLowerCase().includes('vnd.github')) {
      return cleanUpstream;
    }
    return 'application/octet-stream';
  };

  return {
    hasToken: Boolean(token),
    async getRawFile(repo, filePath, ref = 'main') {
      const cacheKey = `${repo}::${ref}::${filePath}`;
      const hit = rawCache.get(cacheKey);
      if (hit && Date.now() < hit.expiresAt) {
        rawCache.delete(cacheKey);
        rawCache.set(cacheKey, hit);
        return { buffer: hit.buffer, contentType: hit.contentType };
      }

      const encoded = filePath.split('/').map(encodeURIComponent).join('/');
      const res = await fetcher(`${apiBase}/repos/${repo}/contents/${encoded}?ref=${encodeURIComponent(ref)}`, {
        headers: headers({ Accept: 'application/vnd.github.raw+json' }),
      });
      if (!res.ok) {
        const err = new Error(`File not found: ${filePath}`);
        err.status = res.status;
        throw err;
      }
      const result = {
        buffer: Buffer.from(await res.arrayBuffer()),
        contentType: inferMimeTypeFromPath(filePath, res.headers.get('content-type')),
      };
      if (result.buffer.length <= 14 * 1024 * 1024) {
        if (hit) {
          rawCacheBytes -= hit.buffer.length;
          rawCache.delete(cacheKey);
        }
        while (rawCache.size >= RAW_CACHE_MAX_ENTRIES || rawCacheBytes + result.buffer.length > RAW_CACHE_MAX_BYTES) {
          const oldestKey = rawCache.keys().next().value;
          if (!oldestKey) break;
          rawCacheBytes -= rawCache.get(oldestKey).buffer.length;
          rawCache.delete(oldestKey);
        }
        rawCache.set(cacheKey, { ...result, expiresAt: Date.now() + RAW_CACHE_TTL_MS });
        rawCacheBytes += result.buffer.length;
      }
      return result;
    },

    async getFileSha(repo, filePath, ref = 'main') {
      const encoded = filePath.split('/').map(encodeURIComponent).join('/');
      try {
        const data = await ghJson(`/repos/${repo}/contents/${encoded}?ref=${encodeURIComponent(ref)}`);
        return data?.sha || null;
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    },

    async getBranchSha(repo, branch = 'main') {
      const data = await ghJson(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
      return data.object.sha;
    },

    async createBranch(repo, branchName, fromSha) {
      return ghJson(`/repos/${repo}/git/refs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: fromSha }),
      });
    },

    async putFile(repo, branchName, filePath, { contentUtf8, contentBase64, message }) {
      const encoded = filePath.split('/').map(encodeURIComponent).join('/');
      const sha = await this.getFileSha(repo, filePath, branchName);
      const b64 = contentBase64 || Buffer.from(contentUtf8 || '', 'utf8').toString('base64');
      const out = await ghJson(`/repos/${repo}/contents/${encoded}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          content: b64,
          branch: branchName,
          ...(sha ? { sha } : {}),
        }),
      });
      invalidateCacheForRepo(repo);
      return out;
    },

    async openPullRequest(repo, { title, body, head, base = 'main' }) {
      return ghJson(`/repos/${repo}/pulls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, body, head, base }),
      });
    },

    async listPullRequests(repo, state = 'open') {
      const prs = await ghJson(`/repos/${repo}/pulls?state=${encodeURIComponent(state)}&per_page=30`);
      return prs.map(pr => ({
        number: pr.number,
        title: pr.title,
        body: pr.body || '',
        state: pr.state,
        url: pr.html_url,
        branch: pr.head?.ref || '',
        createdAt: pr.created_at,
      }));
    },

    async mergePullRequest(repo, prNumber, commitTitle = '') {
      const out = await ghJson(`/repos/${repo}/pulls/${prNumber}/merge`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ merge_method: 'squash', ...(commitTitle ? { commit_title: commitTitle } : {}) }),
      });
      invalidateCacheForRepo(repo);
      return out;
    },

    async closePullRequest(repo, prNumber) {
      return ghJson(`/repos/${repo}/pulls/${prNumber}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: 'closed' }),
      });
    },

    async getCapabilities() {
      if (!token) return { hasToken: false, ownerLogin: '', canCreateRepo: false };
      try {
        const res = await fetcher(`${apiBase}/user`, { headers: headers() });
        if (!res.ok) return { hasToken: true, ownerLogin: '', canCreateRepo: false };
        const scopes = String(res.headers.get('x-oauth-scopes') || '').toLowerCase();
        const user = await res.json().catch(() => ({}));
        // Classic PAT with 'repo' scope can create private repos; fine-grained PATs have empty x-oauth-scopes and may or may not have Administration:Write
        const hasClassicRepo = scopes.split(',').map(s => s.trim()).includes('repo');
        return {
          hasToken: true,
          ownerLogin: user?.login || '',
          canCreateRepo: hasClassicRepo || scopes === '',
          tokenKind: scopes ? 'classic' : 'fine_grained',
        };
      } catch {
        return { hasToken: true, ownerLogin: '', canCreateRepo: false };
      }
    },

    async createPrivateRepo({ name, description = '', organization = '' }) {
      const cleanName = String(name || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 64);
      if (!cleanName) throw new Error('Valid repository name required');
      const endpoint = organization
        ? `/orgs/${encodeURIComponent(organization)}/repos`
        : '/user/repos';
      const data = await ghJson(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          description: description || 'Private hermetic family archive powered by Family Tree Studio',
          private: true,
          auto_init: true,
        }),
      });
      return {
        fullName: data.full_name,
        htmlUrl: data.html_url,
        defaultBranch: data.default_branch || 'main',
      };
    },
  };
}
