#!/usr/bin/env node
/**
 * Rebuild the Best of Framer open dataset: data/*.csv + data/manifest.json.
 *
 * Read-only: every query is a SELECT against the catalogue database.
 *
 *   DATABASE_URL=postgresql://... node scripts/export.mjs [--days=31]
 *
 * Optional env: EXPORT_OUT_DIR (defaults to ./data), DATABASE_URL must have
 * SSL mode rewritten for node-pg (same rule as the site's scripts).
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = process.env.EXPORT_OUT_DIR ? resolve(process.env.EXPORT_OUT_DIR) : join(ROOT, 'data');

const daysArg = process.argv.find((arg) => arg.startsWith('--days='));
const HISTORY_DAYS = Math.max(2, Math.min(90, Number(daysArg?.split('=')[1] ?? 31) || 31));

const raw = process.env.DATABASE_URL;
if (!raw) {
	console.error('DATABASE_URL is not set.');
	process.exit(1);
}
const connectionString = raw.replace(/sslmode=(require|prefer|verify-ca|verify-full)/g, 'sslmode=no-verify');

const SOURCE = 'https://framer.elliotli.dev';
const REPO = 'https://github.com/mbelliot/best-of-framer-data';

const CANON = `
	SELECT DISTINCT ON (type, slug)
		item_id, type, slug, title, author_name, price_cents, main_category,
		published_at, updated_at, created_at
	FROM items
	ORDER BY type, slug, updated_at DESC NULLS LAST, item_id DESC
`;

const LATEST_RANK = `
	SELECT max(r.snapshot_date) AS d
	FROM item_ranks r
	INNER JOIN lists l ON l.list_id = r.list_id
	WHERE l.list_slug = 'template/popular/all'
`;

const SQL_ITEMS = `
	WITH canon AS (${CANON})
	SELECT c.type,
		c.slug,
		c.title,
		coalesce(c.author_name, '') AS author_name,
		coalesce(c.main_category, '') AS category,
		coalesce((
			SELECT string_agg(DISTINCT ic.category, '|' ORDER BY ic.category)
			FROM item_categories ic
			WHERE ic.item_id = c.item_id
		), '') AS tags,
		c.price_cents,
		to_char(c.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS published_at,
		to_char(c.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
	FROM canon c
	WHERE NOT (c.type = 'template' AND c.price_cents IS NOT NULL)
	ORDER BY c.type, c.slug
`;

const SQL_TEMPLATES = `
	WITH canon AS (${CANON}),
	pub AS (
		SELECT * FROM canon WHERE type = 'template' AND price_cents IS NULL
	),
	latest AS (${LATEST_RANK}),
	week_date AS (
		SELECT max(r.snapshot_date) AS d
		FROM item_ranks r
		INNER JOIN lists l ON l.list_id = r.list_id
		WHERE l.list_slug = 'template/popular/all'
			AND r.snapshot_date <= (SELECT d FROM latest) - 7
	),
	latest_ranks AS (
		SELECT r.item_id, r.rank
		FROM item_ranks r
		INNER JOIN lists l ON l.list_id = r.list_id
		WHERE l.list_slug = 'template/popular/all'
			AND r.snapshot_date = (SELECT d FROM latest)
	),
	cat_ranks AS (
		SELECT r.item_id, l.list_slug, r.rank
		FROM item_ranks r
		INNER JOIN lists l ON l.list_id = r.list_id
		WHERE l.list_slug LIKE 'template/popular/%'
			AND r.snapshot_date = (SELECT d FROM latest)
	),
	week_ranks AS (
		SELECT r.item_id, r.rank
		FROM item_ranks r
		INNER JOIN lists l ON l.list_id = r.list_id
		WHERE l.list_slug = 'template/popular/all'
			AND r.snapshot_date = (SELECT d FROM week_date)
	),
	best AS (
		SELECT r.item_id, min(r.rank) AS rank
		FROM item_ranks r
		INNER JOIN lists l ON l.list_id = r.list_id
		WHERE l.list_slug = 'template/popular/all'
		GROUP BY r.item_id
	)
	SELECT p.slug,
		p.title,
		coalesce(p.author_name, '') AS author_name,
		coalesce(p.main_category, '') AS category,
		p.price_cents,
		lr.rank AS rank,
		cr.rank AS category_rank,
		b.rank AS best_rank,
		CASE
			WHEN lr.rank IS NOT NULL AND wr.rank IS NOT NULL THEN wr.rank - lr.rank
		END AS rank_change_7d,
		to_char(p.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS published_at,
		to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
	FROM pub p
	LEFT JOIN latest_ranks lr ON lr.item_id = p.item_id
	LEFT JOIN cat_ranks cr ON cr.item_id = p.item_id
		AND p.main_category IS NOT NULL
		AND cr.list_slug = 'template/popular/' || p.main_category
	LEFT JOIN week_ranks wr ON wr.item_id = p.item_id
	LEFT JOIN best b ON b.item_id = p.item_id
	ORDER BY p.slug
`;

const SQL_RANK_HISTORY = `
	WITH canon AS (${CANON}),
	pub AS (
		SELECT * FROM canon WHERE type = 'template' AND price_cents IS NULL
	),
	latest AS (${LATEST_RANK})
	SELECT to_char(r.snapshot_date, 'YYYY-MM-DD') AS snapshot_date,
		p.slug,
		r.rank
	FROM pub p
	INNER JOIN item_ranks r ON r.item_id = p.item_id
	INNER JOIN lists l ON l.list_id = r.list_id AND l.list_slug = 'template/popular/all'
	WHERE r.snapshot_date >= (SELECT d FROM latest) - ($1::int - 1)
	ORDER BY r.snapshot_date, r.rank, p.slug
`;

const SQL_PRICE_HISTORY = `
	WITH canon AS (${CANON}),
	pub AS (
		SELECT * FROM canon WHERE type = 'template' AND price_cents IS NULL
	)
	SELECT p.slug,
		to_char(s.snapshot_date, 'YYYY-MM-DD') AS snapshot_date,
		s.price_cents
	FROM pub p
	INNER JOIN item_snapshots s ON s.item_id = p.item_id
	ORDER BY p.slug, s.snapshot_date
`;

const usd = (cents) => (cents == null ? '0.00' : (Number(cents) / 100).toFixed(2));

const csvCell = (value) => {
	if (value === null || value === undefined) return '';
	const text = String(value);
	return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const toCsv = (columns, rows) =>
	`${columns.join(',')}\n${rows.map((row) => columns.map((column) => csvCell(row[column])).join(',')).join('\n')}\n`;

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

const itemUrl = (type, slug) => `${SOURCE}/${type}/${slug}`;

const client = new pg.Client({ connectionString });
await client.connect();

try {
	const dates = await client.query(`
		SELECT
			(SELECT max(r.snapshot_date)::text FROM item_ranks r
			 INNER JOIN lists l ON l.list_id = r.list_id
			 WHERE l.list_slug = 'template/popular/all') AS latest_rank_date,
			(SELECT max(snapshot_date)::text FROM item_snapshots) AS latest_price_date
	`);
	const { latest_rank_date: latestRankDate, latest_price_date: latestPriceDate } = dates.rows[0];
	console.log(`Snapshot dates: ranks ${latestRankDate}, prices ${latestPriceDate}`);

	// 1. items.csv — every canonical public item (templates, components, vectors, plugins).
	const itemRows = (
		await client.query(SQL_ITEMS)
	).rows.map((row) => ({
		type: row.type,
		slug: row.slug,
		title: row.title,
		author_name: row.author_name,
		category: row.category,
		tags: row.tags,
		price_usd: usd(row.price_cents),
		is_free: row.price_cents == null ? 'true' : 'false',
		published_at: row.published_at ?? '',
		updated_at: row.updated_at ?? '',
		url: itemUrl(row.type, row.slug),
	}));
	const itemsCsv = toCsv(
		[
			'type',
			'slug',
			'title',
			'author_name',
			'category',
			'tags',
			'price_usd',
			'is_free',
			'published_at',
			'updated_at',
			'url',
		],
		itemRows,
	);

	// 2. templates.csv — listed (free) templates with latest rank facts.
	const templateRows = (
		await client.query(SQL_TEMPLATES)
	).rows.map((row) => ({
		slug: row.slug,
		title: row.title,
		author_name: row.author_name,
		category: row.category,
		price_usd: usd(row.price_cents),
		rank: row.rank ?? '',
		category_rank: row.category_rank ?? '',
		best_rank: row.best_rank ?? '',
		rank_change_7d: row.rank_change_7d ?? '',
		published_at: row.published_at ?? '',
		updated_at: row.updated_at ?? '',
		url: itemUrl('template', row.slug),
	}));
	const templatesCsv = toCsv(
		[
			'slug',
			'title',
			'author_name',
			'category',
			'price_usd',
			'rank',
			'category_rank',
			'best_rank',
			'rank_change_7d',
			'published_at',
			'updated_at',
			'url',
		],
		templateRows,
	);

	// 3. template-rank-history.csv — rolling daily overall rank window.
	const rankRows = (
		await client.query(SQL_RANK_HISTORY, [HISTORY_DAYS])
	).rows.map((row) => ({
		snapshot_date: row.snapshot_date,
		slug: row.slug,
		rank: row.rank,
	}));
	const rankHistoryCsv = toCsv(['snapshot_date', 'slug', 'rank'], rankRows);

	// 4. template-price-history.csv — every price snapshot for listed templates.
	const priceRows = (
		await client.query(SQL_PRICE_HISTORY)
	).rows.map((row) => ({
		slug: row.slug,
		snapshot_date: row.snapshot_date,
		price_usd: usd(row.price_cents),
		price_cents: row.price_cents,
	}));
	const priceHistoryCsv = toCsv(
		['slug', 'snapshot_date', 'price_usd'],
		priceRows.map(({ slug, snapshot_date, price_usd }) => ({ slug, snapshot_date, price_usd })),
	);

	await mkdir(OUT_DIR, { recursive: true });

	const files = [
		{ name: 'items.csv', csv: itemsCsv, rows: itemRows.length },
		{ name: 'templates.csv', csv: templatesCsv, rows: templateRows.length },
		{ name: 'template-rank-history.csv', csv: rankHistoryCsv, rows: rankRows.length },
		{ name: 'template-price-history.csv', csv: priceHistoryCsv, rows: priceRows.length },
	];

	const fileManifest = [];
	for (const file of files) {
		const path = join(OUT_DIR, file.name);
		await writeFile(path, file.csv, 'utf8');
		fileManifest.push({
			path: relative(ROOT, path).replaceAll('\\', '/'),
			rows: file.rows,
			bytes: Buffer.byteLength(file.csv),
			sha256: sha256(file.csv),
		});
		console.log(`wrote ${file.name}: ${file.rows} rows, ${Buffer.byteLength(file.csv)} bytes`);
	}

	const byType = {};
	for (const row of itemRows) byType[row.type] = (byType[row.type] ?? 0) + 1;
	const rankedTemplates = templateRows.filter((row) => row.rank !== '').length;
	const paidSnapshotTemplates = new Set(priceRows.filter((row) => row.price_cents > 0).map((row) => row.slug)).size;
	const rankDates = [...new Set(rankRows.map((row) => row.snapshot_date))];

	const manifest = {
		name: 'best-of-framer-data',
		description: 'Open dataset of Framer templates, components, vectors and plugins tracked by Best of Framer.',
		source: SOURCE,
		repository: REPO,
		generated_at: new Date().toISOString(),
		rank_snapshot_date: latestRankDate,
		price_snapshot_date: latestPriceDate,
		rank_history: {
			days: HISTORY_DAYS,
			start: rankDates[0] ?? null,
			end: rankDates.at(-1) ?? null,
			rows: rankRows.length,
		},
		counts: {
			items: itemRows.length,
			items_by_type: byType,
			templates: templateRows.length,
			templates_ranked_latest: rankedTemplates,
			templates_previously_paid: paidSnapshotTemplates,
			rank_history_rows: rankRows.length,
			price_history_rows: priceRows.length,
			price_snapshot_dates: new Set(priceRows.map((row) => row.snapshot_date)).size,
		},
		files: fileManifest,
	};
	const manifestPath = join(OUT_DIR, 'manifest.json');
	await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
	console.log(`wrote manifest.json: ${itemRows.length} items, ${templateRows.length} templates, ${rankRows.length} rank rows, ${priceRows.length} price rows`);
} finally {
	await client.end();
}
