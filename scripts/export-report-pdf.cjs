const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const inputPath = path.join(repoRoot, 'README.md');
const stage = (
  process.argv[2]
  || process.env.ENERGYCORE_REPORT_MILESTONE
  || 'tb1'
).toLowerCase();

if (!/^[a-z0-9-]+$/.test(stage)) {
  throw new Error('Stage must contain only lowercase letters, numbers, or hyphens.');
}
const milestone = stage.toUpperCase();
const outputPath = path.join(
  repoRoot,
  'output',
  'pdf',
  `upc-pre-202610-1asi0732-9100-teralume-report-${stage}.pdf`,
);
const tempDirectory = path.join(repoRoot, 'tmp', 'pdfs');
const tempHtmlPath = path.join(tempDirectory, `energycore-report-${stage}.html`);

const extensionsRoot = path.join(os.homedir(), '.vscode', 'extensions');
const extensionDirectory = (fs.existsSync(extensionsRoot)
  ? fs.readdirSync(extensionsRoot, { withFileTypes: true })
  : [])
  .filter((entry) => entry.isDirectory() && entry.name.startsWith('yzane.markdown-pdf-'))
  .map((entry) => path.join(extensionsRoot, entry.name))
  .sort()
  .at(-1);

const bundledModules = path.join(
  os.homedir(),
  '.cache',
  'codex-runtimes',
  'codex-primary-runtime',
  'dependencies',
  'node',
  'node_modules',
);
const { marked } = require(path.join(bundledModules, 'marked'));
const { chromium } = require(path.join(bundledModules, 'playwright'));

const browserCandidates = [
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
].filter(Boolean);
const executablePath = browserCandidates.find((candidate) => fs.existsSync(candidate));

if (!executablePath) {
  throw new Error('Microsoft Edge or Google Chrome was not found.');
}

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function main() {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.mkdirSync(tempDirectory, { recursive: true });

  // Draft evidence is available on its GitFlow branch before the final release.
  const revision = stage === 'tb2'
    ? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
    : 'main';
  const sourceBase = `https://github.com/teralume/energycore-report/blob/${revision}/`;
  const markdown = fs.readFileSync(inputPath, 'utf8');
  const content = marked.parse(markdown, { gfm: true, breaks: false });
  const styles = extensionDirectory
    ? ['markdown.css', 'markdown-pdf.css', 'tomorrow.css']
        .map((name) => fs.readFileSync(path.join(extensionDirectory, 'styles', name), 'utf8'))
        .join('\n')
    : 'body { color: #1f2937; line-height: 1.45; } h1, h2, h3, h4 { color: #111827; }';
  const baseUrl = pathToFileURL(`${repoRoot}${path.sep}`).href;
  const title = `EnergyCore - Project Report ${milestone}`;
  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <base href="${escapeHtml(baseUrl)}">
  <title>${escapeHtml(title)}</title>
  <style>
    ${styles}
    body { font-family: "Segoe UI", Arial, sans-serif; }
    img { max-width: 100%; height: auto; }
    table { width: 100%; font-size: 9pt; break-inside: auto; }
    .version-history { font-size: 8.5pt; line-height: 1.35; }
    .version-history th, .version-history td { padding: 6px; }
    .student-outcome { break-before: page; }
    .student-outcome-table { line-height: 1.35; }
    .student-outcome-table td { vertical-align: top; padding: 8px; }
    .student-outcome-table th:nth-child(1) { width: 18%; }
    .student-outcome-table th:nth-child(2) { width: 60%; }
    .student-outcome-table th:nth-child(3) { width: 22%; }
    tr, img, pre, blockquote { break-inside: avoid; }
    h1, h2, h3, h4 { break-after: avoid; }
    p:has(> img[src*="evidence/tb2/"]) { break-after: avoid; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; }
    code { overflow-wrap: anywhere; }
    a { color: #5b21b6; text-decoration: none; }
    @page { size: A4; margin: 1.5cm 1cm 1cm; }
  </style>
</head>
<body class="markdown-body">${content}</body>
</html>`;
  fs.writeFileSync(tempHtmlPath, html, 'utf8');

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--allow-file-access-from-files'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(tempHtmlPath).href, { waitUntil: 'load', timeout: 60000 });
    await page.evaluate(async (sourceBase) => {
      // Match the report's Markdown contents links, including accented titles.
      const slugs = new Map();
      for (const heading of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
        if (heading.textContent.trim() === 'Registro de Versiones del Informe') {
          heading.nextElementSibling?.classList.add('version-history');
        }
        if (heading.textContent.trim() === 'Student Outcome') {
          heading.classList.add('student-outcome');
          let next = heading.nextElementSibling;
          while (next && next.tagName !== 'TABLE') next = next.nextElementSibling;
          next?.classList.add('student-outcome-table');
        }
        const base = heading.textContent.trim().toLowerCase()
          .replace(/[^\p{L}\p{N}_\s-]/gu, '').replaceAll(' ', '-');
        const count = slugs.get(base) || 0;
        slugs.set(base, count + 1);
        heading.id = count ? `${base}-${count}` : base;
      }
      const missing = Array.from(document.querySelectorAll('a[href^="#"]'))
        .map((link) => decodeURIComponent(link.getAttribute('href').slice(1)))
        .filter((target) => target && !document.getElementById(target));
      if (missing.length) throw new Error(`Missing report link targets: ${[...new Set(missing)].join(', ')}`);
      // The delivered PDF must not depend on this computer's repository path.
      for (const link of document.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href');
        if (href && !/^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(href)) {
          link.href = new URL(href, sourceBase).href;
        }
      }
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, (image) => image.decode()));
    }, sourceBase);
    await page.pdf({
      path: outputPath,
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: `<div style="font-size:8px;margin-left:1cm;color:#555">${escapeHtml(title)}</div>`,
      footerTemplate: '<div style="font-size:8px;margin:0 auto;color:#555"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      margin: { top: '1.5cm', right: '1cm', bottom: '1cm', left: '1cm' },
    });
  } finally {
    await browser.close();
  }

  fs.rmSync(tempHtmlPath, { force: true });
  console.log(outputPath);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
