#!/usr/bin/env node
// 组装桌面壳的打包载荷：把仓库根构建好的 server/dist、web/dist 复制进 desktop/，
// 并把根 package.json 的版本号同步到本包。
// 本包 name 必须与根包一致（film-studio-dashboard）：server 的 readVersion 在 asar 里
// 向上找同名 package.json 读版本，名字对不上会显示 0.0.0。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(DESKTOP, '..');

const serverDist = path.join(ROOT, 'server', 'dist');
const webDist = path.join(ROOT, 'web', 'dist');
for (const [label, dir] of [['server/dist', serverDist], ['web/dist', webDist]]) {
  if (!fs.existsSync(dir)) {
    console.error(`[desktop] 缺少 ${label}：请先在仓库根执行 npm run build`);
    process.exit(1);
  }
}

// 先清理旧载荷再复制，防止上一版已删除的文件残留进包里
for (const sub of ['server', 'web']) {
  fs.rmSync(path.join(DESKTOP, sub), { recursive: true, force: true });
}
fs.cpSync(serverDist, path.join(DESKTOP, 'server', 'dist'), { recursive: true });
fs.cpSync(webDist, path.join(DESKTOP, 'web', 'dist'), { recursive: true });

const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
const pkgPath = path.join(DESKTOP, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
if (pkg.version !== rootPkg.version) {
  pkg.version = rootPkg.version;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  console.log(`[desktop] 版本同步：${rootPkg.version}`);
}
console.log('[desktop] 载荷就绪：server/dist 与 web/dist 已复制');
