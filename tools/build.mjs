// Bundles src/main.js (ES modules + three.js) into one classic script build/game.js,
// so index.html works when opened directly from disk (file://) without a web server.
import { build, context } from 'esbuild';
const watch = process.argv.includes('--watch');
const opts = {
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  outfile: 'build/game.js',
  minify: !process.argv.includes('--dev'),
  sourcemap: process.argv.includes('--dev') ? 'inline' : false,
  legalComments: 'none',
  loader: { '.css': 'text' },
  logLevel: 'info',
};
if (watch) { const ctx = await context(opts); await ctx.watch(); } else { await build(opts); }
