// Small JSON store on disk. Writes go to a temp file first, so a crash never leaves half a file.
const fs = require('fs');
const path = require('path');

class Store {
  constructor(dir, name, empty) {
    this.file = path.join(dir, name);
    fs.mkdirSync(dir, { recursive: true });
    try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { this.data = empty; }
    this.timer = null;
  }
  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    }, 200);
  }
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    fs.writeFileSync(this.file, JSON.stringify(this.data));
  }
}

module.exports = { Store };
