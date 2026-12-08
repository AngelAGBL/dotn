const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { randomUUID } = require('node:crypto');

const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
const skipped = new Set(['node_modules', 'vendor', 'dist', 'build', 'out', 'target', '__pycache__']);
const enums = {
  status: ['pending', 'in-progress', 'completed', 'in-review', 'blocked', 'cancelled'],
  priority: ['low', 'medium', 'high', 'critical'],
  effort: ['small', 'medium', 'large']
};

function scanTasks(root) {
  const tasks = [], archived = [], errors = [], invalid = new Set();
  // Directory descriptors pin each ancestor, preventing symlink swaps while walking.
  function openRoot() {
    let fd = fs.openSync('/', O_RDONLY | O_DIRECTORY);
    try {
      for (const part of path.resolve(root).split('/').filter(Boolean)) {
        const next = fs.openSync(`/proc/self/fd/${fd}/${part}`, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
        fs.closeSync(fd);
        fd = next;
      }
      return fd;
    } catch (error) { fs.closeSync(fd); throw error; }
  }
  function parse(content, name, group, target) {
    const match = content.match(/^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m);
    if (match && match.index !== 0) { errors.push(`${name}: missing frontmatter`); return; }
    if (!match) { errors.push(`${name}: missing or unclosed frontmatter`); return; }
    let data;
    try { data = YAML.parse(match[1], { uniqueKeys: true }); }
    catch { errors.push(`${name}: invalid YAML`); return; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      errors.push(`${name}: invalid frontmatter`); return;
    }
    const task = { ...data, path: name, body: content.slice(match[0].length).trim(), group: data.group || group };
    if (typeof task.id !== 'string' || !task.id.trim() || typeof task.title !== 'string' || !task.title.trim()) {
      errors.push(`${name}: id and title must be non-empty strings`); return;
    }
    const previousErrors = errors.length;
    for (const [field, allowed] of Object.entries(enums)) {
      if (task[field] != null && task[field] !== '' && !allowed.includes(task[field])) errors.push(`${name}: invalid ${field}`);
    }
    if (task.dependencies == null) task.dependencies = [];
    if (!Array.isArray(task.dependencies) || task.dependencies.some(id => typeof id !== 'string' || !id)) {
      errors.push(`${name}: invalid dependencies`); task.dependencies = [''];
    }
    if (task.parent != null && typeof task.parent !== 'string') {
      errors.push(`${name}: invalid parent`); task.parent = '';
    }
    if (errors.length !== previousErrors) invalid.add(task);
    target.push(task);
  }
  function walk(fd, relative, inArchive = false) {
    const tree = { path: relative, description: null, children: [], tasks: [] };
    const entries = fs.readdirSync(`/proc/self/fd/${fd}`, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) { errors.push(`${name}: symbolic link rejected`); continue; }
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || skipped.has(entry.name)) continue;
        let child;
        try {
          child = fs.openSync(`/proc/self/fd/${fd}/${entry.name}`, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
          const subtree = walk(child, name, inArchive || entry.name === 'archive');
          if (!inArchive && entry.name !== 'archive') tree.children.push(subtree);
        } catch (error) { errors.push(`${name}: cannot read directory`); }
        finally { if (child !== undefined) fs.closeSync(child); }
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        let file;
        try {
          file = fs.openSync(`/proc/self/fd/${fd}/${entry.name}`, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
          const stat = fs.fstatSync(file);
          if (!stat.isFile() || stat.nlink !== 1) throw new Error('not a regular unlinked file');
          const content = fs.readFileSync(file, 'utf8');
          if (entry.name === 'index.md') {
            tree.description = content;
            const target = inArchive ? archived : tasks;
            const count = target.length;
            parse(content, name, path.posix.basename(relative) || '', target);
            if (!inArchive && target.length > count) tree.tasks.push(target[target.length - 1].id);
          } else {
            const target = inArchive ? archived : tasks;
            const count = target.length;
            parse(content, name, path.posix.basename(relative) || '', target);
            if (!inArchive && target.length > count) tree.tasks.push(target[target.length - 1].id);
          }
        } catch (error) { errors.push(`${name}: cannot read file`); }
        finally { if (file !== undefined) fs.closeSync(file); }
      }
    }
    return tree;
  }
  const fd = openRoot();
  let tree;
  try { tree = walk(fd, ''); } finally { fs.closeSync(fd); }
  const byId = new Map(), duplicates = new Set();
  for (const task of [...tasks, ...archived]) {
    if (byId.has(task.id)) { duplicates.add(task.id); errors.push(`${task.path}: duplicate id ${task.id}`); }
    else byId.set(task.id, task);
  }
  for (const task of tasks) {
    for (const dep of task.dependencies) if (!byId.has(dep)) {
      errors.push(`${task.path}: missing dependency ${dep}`); invalid.add(task);
    }
    if (task.parent && !byId.has(task.parent)) {
      errors.push(`${task.path}: missing parent ${task.parent}`); invalid.add(task);
    }
  }
  function cycles(field) {
    const visiting = new Set(), done = new Set();
    function visit(id, chain) {
      if (visiting.has(id)) {
        errors.push(`${field} cycle: ${[...chain, id].join(' -> ')}`);
        for (const member of chain.slice(chain.indexOf(id))) invalid.add(byId.get(member));
        return;
      }
      if (done.has(id) || !byId.has(id)) return;
      visiting.add(id);
      const task = byId.get(id);
      for (const next of field === 'dependencies' ? task.dependencies : task.parent ? [task.parent] : []) visit(next, [...chain, id]);
      visiting.delete(id); done.add(id);
    }
    for (const task of tasks) visit(task.id, []);
  }
  cycles('dependencies'); cycles('parent');
  for (const task of tasks) {
    task.dependenciesComplete = task.dependencies.every(id =>
      !duplicates.has(id) && !invalid.has(byId.get(id)) && byId.get(id)?.status === 'completed');
  }
  const rank = { critical: 4, high: 3, medium: 2, low: 1 };
  const available = tasks.filter(task =>
    !invalid.has(task) && !duplicates.has(task.id) && ['pending', 'in-progress'].includes(task.status) &&
    task.dependenciesComplete &&
    !tasks.some(child => child.parent === task.id && !['completed', 'cancelled'].includes(child.status))
  ).sort((a, b) => (rank[b.priority] || 1) - (rank[a.priority] || 1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { tree, tasks, available, errors };
}

function mountTasks(app, { root, origin = process.env.APP_ORIGIN || 'http://localhost:5173', collaboration }) {
  function mutation(req, res, next) {
    if (!req.session?.user) return res.status(401).json({ error: 'Authentication required' });
    if (req.get('origin') !== origin) return res.status(403).json({ error: 'Origin not allowed' });
    next();
  }
  app.post('/api/tasks', mutation, (req, res) => {
    const { title, path: directory = '' } = req.body || {};
    if (typeof title !== 'string' || !title.trim() || title.length > 1024 ||
        typeof directory !== 'string' || (directory && directory.split('/').some(part =>
          !part || part === '.' || part === '..' || part.startsWith('.') || part.includes('\0') ||
          part === 'archive' || skipped.has(part)))) {
      return res.status(400).json({ error: 'Invalid task' });
    }
    let dir, file;
    try {
      dir = fs.openSync('/', O_RDONLY | O_DIRECTORY);
      for (const part of [...path.resolve(root).split('/').filter(Boolean), ...directory.split('/').filter(Boolean)]) {
        const next = fs.openSync(`/proc/self/fd/${dir}/${part}`, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
        fs.closeSync(dir);
        dir = next;
      }
      const id = randomUUID();
      const name = `${id}.md`;
      file = fs.openSync(`/proc/self/fd/${dir}/${name}`, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW, 0o600);
      fs.writeFileSync(file, `---\n${YAML.stringify({ id, title: title.trim(), status: 'pending' })}---\n`);
      fs.fsyncSync(file);
      fs.fsyncSync(dir);
      res.status(201).json({ id, path: directory ? `${directory}/${name}` : name });
    } catch {
      res.status(400).json({ error: 'Cannot create task' });
    } finally {
      if (file !== undefined) fs.closeSync(file);
      if (dir !== undefined) fs.closeSync(dir);
    }
  });
  app.post('/api/tasks/convert', mutation, async (req, res) => {
    const id = req.body?.path;
    if (typeof id !== 'string' || !/\.md$/i.test(id) || id.split('/').some(part =>
      !part || part.startsWith('.') || part.includes('\0') || part === 'archive' || skipped.has(part)) ||
      path.posix.basename(id).toLowerCase() === 'index.md') {
      return res.status(400).json({ error: 'Invalid task path' });
    }
    if (!collaboration) return res.status(409).json({ error: 'Collaboration coordination unavailable' });
    try {
      const destinationId = `${id.slice(0, -3)}/index.md`;
      const result = await collaboration.withUnopenedDocument([id, destinationId], () => {
        const scan = scanTasks(root);
        const task = scan.tasks.find(item => item.path === id);
        if (!task || scan.errors.length) return { status: 409, error: 'Task tree invalid or task not found' };
        const parts = id.split('/');
        const name = parts.pop();
        const target = name.slice(0, -3);
        if (!target || target.startsWith('.') || skipped.has(target) || target === 'archive') {
          return { status: 400, error: 'Invalid subtree name' };
        }
        let dir, source, child;
        try {
          dir = fs.openSync('/', O_RDONLY | O_DIRECTORY);
          for (const part of [...path.resolve(root).split('/').filter(Boolean), ...parts]) {
            const next = fs.openSync(`/proc/self/fd/${dir}/${part}`, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
            fs.closeSync(dir);
            dir = next;
          }
          const base = `/proc/self/fd/${dir}`;
          source = fs.openSync(`${base}/${name}`, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
          const stat = fs.fstatSync(source);
          if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unsafe source');
          fs.mkdirSync(`${base}/${target}`);
          child = fs.openSync(`${base}/${target}`, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
          fs.fsyncSync(dir);
          const destination = `/proc/self/fd/${child}/index.md`;
          fs.linkSync(`${base}/${name}`, destination);
          const linked = fs.lstatSync(destination);
          const current = fs.lstatSync(`${base}/${name}`);
          if (linked.dev !== stat.dev || linked.ino !== stat.ino || current.dev !== stat.dev || current.ino !== stat.ino) {
            throw new Error('Source changed');
          }
          fs.fsyncSync(source);
          fs.fsyncSync(child);
          fs.unlinkSync(`${base}/${name}`);
          fs.fsyncSync(dir);
          return { status: 200, path: [...parts, target, 'index.md'].join('/'), id: task.id };
        } finally {
          if (child !== undefined) fs.closeSync(child);
          if (source !== undefined) fs.closeSync(source);
          if (dir !== undefined) fs.closeSync(dir);
        }
      });
      if (!result) return res.status(409).json({ error: 'Collaborative state exists' });
      return res.status(result.status).json(result);
    } catch { return res.status(409).json({ error: 'Conversion failed; inspect source and destination before retrying' }); }
  });
  app.get('/api/tasks', (req, res) => {
    if (!req.session?.user) return res.status(401).json({ error: 'Authentication required' });
    const selected = req.query.path;
    if (selected !== undefined && (typeof selected !== 'string' || selected.startsWith('/') ||
      selected.split('/').some(part => part === '..' || part === '.' || part === ''))) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    try {
      const result = scanTasks(root);
      if (result.errors.some(error => error.includes('symbolic link rejected') || error.includes('cannot read'))) {
        return res.status(400).json({ error: 'Unsafe or unreadable task tree' });
      }
      if (selected) {
        const find = node => node.path === selected ? node : node.children.map(find).find(Boolean);
        const tree = find(result.tree);
        if (!tree) return res.status(404).json({ error: 'Tree not found' });
        const prefix = `${selected}/`;
        result.tree = tree;
        result.tasks = result.tasks.filter(task => task.path.startsWith(prefix));
        result.available = result.available.filter(task => task.path.startsWith(prefix));
      }
      res.json(result);
    } catch { res.status(500).json({ error: 'Task tree unavailable' }); }
  });
}

module.exports = { scanTasks, mountTasks };
