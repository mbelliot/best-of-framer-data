#!/usr/bin/env node
/**
 * Mirror the visible Q&A from Best of Framer's static FAQ pages into
 * answers/*.md, plus an index at answers/README.md.
 *
 * Reads the FAQPage JSON-LD published on each live page — no database access.
 * The programmatic /alternatives/<slug> Q&A is intentionally not mirrored
 * (its answers change with the daily rankings).
 *
 *   node scripts/mirror-answers.mjs [--date=YYYY-MM-DD]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'answers');
const SOURCE = 'https://framer.elliotli.dev';

/** Static FAQ pages, in site order. */
const STATIC_PATHS = [
	'/framer-template-statistics',
	'/framer-pricing',
	'/framer-free-plan',
	'/framer-annual-billing',
	'/cancel-framer',
	'/framer-vs-webflow',
	'/framer-vs-wix',
	'/free-framer-templates',
];

const dateArg = process.argv.find((arg) => arg.startsWith('--date='));
const MIRROR_DATE = /^\d{4}-\d{2}-\d{2}$/.test(dateArg?.split('=')[1] ?? '')
	? dateArg.split('=')[1]
	: new Date().toISOString().slice(0, 10);

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function fetchText(url) {
	let lastError;
	for (let attempt = 1; attempt <= 3; attempt += 1) {
		try {
			const response = await fetch(url, {
				headers: {
					'user-agent': 'best-of-framer-data mirror (+https://github.com/mbelliot/best-of-framer-data)',
					accept: 'text/html,application/xml;q=0.9,*/*;q=0.5',
				},
				signal: AbortSignal.timeout(30_000),
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			return await response.text();
		} catch (error) {
			lastError = error;
			if (attempt < 3) await sleep(800 * attempt);
		}
	}
	throw new Error(`Failed to fetch ${url}: ${lastError?.message ?? 'unknown error'}`);
}

const decodeEntities = (text) =>
	text
		.replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
		.replace(/&nbsp;/g, ' ')
		.replace(/&quot;/g, '"')
		.replace(/&apos;|&#39;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');

const clean = (text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '');

function pageTitle(html) {
	const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
	if (!match) return 'Best of Framer page';
	return clean(decodeEntities(match[1])).replace(/\s*·\s*Best of Framer\s*$/i, '');
}

function isFaqPage(node) {
	const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
	return types.includes('FAQPage');
}

function findFaqPages(value, found = []) {
	if (Array.isArray(value)) {
		for (const entry of value) findFaqPages(entry, found);
	} else if (value && typeof value === 'object') {
		if (isFaqPage(value)) found.push(value);
		for (const child of Object.values(value)) findFaqPages(child, found);
	}
	return found;
}

function extractFaqPairs(html) {
	const scripts = [
		...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
	].map((match) => match[1]);
	const pages = [];
	for (const script of scripts) {
		let parsed;
		try {
			parsed = JSON.parse(script);
		} catch {
			continue;
		}
		findFaqPages(parsed, pages);
	}
	const seen = new Set();
	const pairs = [];
	for (const node of pages) {
		const entities = Array.isArray(node.mainEntity) ? node.mainEntity : [];
		for (const entity of entities) {
			const question = clean(entity?.name);
			const answer = clean(entity?.acceptedAnswer?.text);
			if (!question || !answer || seen.has(question)) continue;
			seen.add(question);
			pairs.push({ question, answer });
		}
	}
	return pairs;
}

const sitemap = await fetchText(`${SOURCE}/sitemap-pages.xml`);
const nichePaths = [];
	for (const match of sitemap.matchAll(/<loc>(https:\/\/framer\.elliotli\.dev\/framer-templates-for\/[^/<\s]+)<\/loc>/g)) {
	const path = new URL(match[1]).pathname;
	if (!nichePaths.includes(path)) nichePaths.push(path);
}

const pages = [
	...nichePaths.map((path) => ({ path, kind: 'niche' })),
	...STATIC_PATHS.map((path) => ({ path, kind: 'static' })),
];

const results = [];
const BATCH = 4;
for (let index = 0; index < pages.length; index += BATCH) {
	const batch = pages.slice(index, index + BATCH);
	const settled = await Promise.all(
		batch.map(async (page) => {
			const url = `${SOURCE}${page.path}`;
			const html = await fetchText(url);
			return {
				...page,
				url,
				title: pageTitle(html),
				pairs: extractFaqPairs(html),
			};
		}),
	);
	results.push(...settled);
	const done = Math.min(index + batch.length, pages.length);
	console.log(`fetched ${done}/${pages.length}`);
}

const missing = results.filter((page) => page.pairs.length === 0);
if (missing.length > 0) {
	console.error(`No FAQPage Q&A found on: ${missing.map((page) => page.path).join(', ')}`);
	process.exit(1);
}

await mkdir(OUT_DIR, { recursive: true });

const slugOf = (path) => path.split('/').filter(Boolean).pop();

for (const page of results) {
	const slug = slugOf(page.path);
	const file = [
		`# ${page.title} — Q&A`,
		'',
		`Canonical source: ${page.url} · Mirrored: ${MIRROR_DATE} · ${page.pairs.length} answers`,
		'',
		'> Read-only mirror of the visible Q&A on the Best of Framer page above.',
		'> Current template picks, rankings and updates stay on the live page.',
		'',
		...page.pairs.map(({ question, answer }) => `## ${question}\n\n${answer}\n\n`),
	]
		.join('\n')
		.trimEnd()
		.concat('\n');
	await writeFile(join(OUT_DIR, `${slug}.md`), file, 'utf8');
}

const totalAnswers = results.reduce((sum, page) => sum + page.pairs.length, 0);
const tableRows = (list) =>
	list
		.map((page) => {
			const slug = slugOf(page.path);
			const label = page.title.replace(/\s+—\s+Q&A$/, '');
			return `| [${label}](./${slug}.md) | ${page.pairs.length} | [${page.path}](${page.url}) |`;
		})
		.join('\n');

const index = `# Best of Framer — Q&A mirror

Read-only mirror of the question-and-answer sections on
[Best of Framer](https://framer.elliotli.dev): ${results.length} pages and
${totalAnswers} questions, mirrored ${MIRROR_DATE}. Each file links back to its
canonical page; live rankings, prices and template picks stay on the site.

Not mirrored: the dynamic template-alternatives Q&A (\`/alternatives/<slug>\`),
because those answers change with the daily rankings.

## Niche guides (${nichePaths.length})

| Page | Questions | Source |
| --- | ---: | --- |
${tableRows(results.filter((page) => page.kind === 'niche'))}

## Framer questions (${STATIC_PATHS.length})

| Page | Questions | Source |
| --- | ---: | --- |
${tableRows(results.filter((page) => page.kind === 'static'))}

Refresh: \`npm run mirror:answers\` (reads the live pages' FAQPage JSON-LD; no
database needed). Data files: see [../README.md](../README.md).
`;

await writeFile(join(OUT_DIR, 'README.md'), index, 'utf8');

console.log(`wrote ${results.length} Q&A pages (${totalAnswers} answers) to answers/`);
