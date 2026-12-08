const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;

function createTaskStore(root) {
  function withDocument(id, fn) {
    if (typeof id !== 'string' || !/\.md$/i.test(id) ||
        id.split('/').some(part => !part || part === '.' || part === '..' || part.includes('\0'))) {
      throw new Error('Invalid document path');
    }
    const parts = id.split('/');
    const name = parts.pop();
    let dir = fs.openSync('/', O_RDONLY | O_DIRECTORY);
    let file;
    try {
      for (const part of [...path.resolve(root).split('/').filter(Boolean), ...parts]) {
        const next = fs.openSync(`/proc/self/fd/${dir}/${part}`, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
        fs.closeSync(dir);
        dir = next;
      }
      file = fs.openSync(`/proc/self/fd/${dir}/${name}`, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
      const stat = fs.fstatSync(file);
      if (!stat.isFile() || stat.nlink !== 1) throw new Error('Not a regular unlinked document');
      return fn(dir, file, name, stat);
    } finally {
      if (file !== undefined) fs.closeSync(file);
      fs.closeSync(dir);
    }
  }
  return {
    read(id) {
      return withDocument(id, (dir, file) => fs.readFileSync(file, 'utf8'));
    },
    write(id, text) {
      if (typeof text !== 'string') throw new TypeError('Document text must be a string');
      return withDocument(id, (dir, file, name, stat) => {
        const base = `/proc/self/fd/${dir}`;
        const temp = `${base}/.task-store-${randomBytes(16).toString('hex')}`;
        let fd;
        let created = false;
        try {
          fd = fs.openSync(temp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600);
          created = true;
          fs.fchownSync(fd, stat.uid, stat.gid);
          fs.fchmodSync(fd, stat.mode & 0o7777);
          fs.writeFileSync(fd, text, 'utf8');
          fs.fsyncSync(fd);
          fs.closeSync(fd);
          fd = undefined;
          // shortcut: external writers can replace the target between validation and rename; use coordinated locking for concurrent writers.
          const current = fs.lstatSync(`${base}/${name}`);
          if (!current.isFile() || current.dev !== stat.dev || current.ino !== stat.ino) {
            throw new Error('Document changed during write');
          }
          fs.renameSync(temp, `${base}/${name}`);
          created = false;
          fs.fsyncSync(dir);
        } finally {
          if (fd !== undefined) fs.closeSync(fd);
          if (created) fs.unlinkSync(temp);
        }
      });
    }
  };
}

module.exports = { createTaskStore };
