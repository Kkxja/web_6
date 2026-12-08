import express from 'express';
import pgPromise from 'pg-promise';
import 'dotenv/config';

import fs from 'node:fs';
import YAML from 'yaml';
import swaggerUi from 'swagger-ui-express';

import { randomInt } from 'node:crypto';

const app = express();
const pgp = pgPromise();

const PORT = Number(process.env.PORT || 4000);
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`)
    .replace(/\/+$/, '');

const db = pgp({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
});

app.use(express.json());

const openapi = YAML.parse(
    fs.readFileSync(new URL('./openapi.yaml', import.meta.url), 'utf8')
);

app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi));

function generateCode() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let code = '';

    for (let i = 0; i < 7; i++) {
        code += chars[randomInt(chars.length)];
    }

    return code;
}

function validateUrl(value) {
    if (typeof value !== 'string') {
        return false;
    }

    try {
        const url = new URL(value);

        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

function formatLink(row) {
    return {
        code: row.code,
        shortUrl: `${BASE_URL}/${row.code}`,
        originalUrl: row.original_url,
        createdAt: row.created_at,
        clicks: row.clicks
    };
}

app.get('/api/health', async (req, res) => {
    try {
        await db.one('SELECT 1');

        res.status(200).json({
            status: 'ok',
            database: 'up'
        });
    } catch {
        res.status(503).json({
            error: {
                code: 'DATABASE_UNAVAILABLE',
                message: 'База даних недоступна'
            }
        });
    }
});

app.post('/api/links', async (req, res) => {
    const { originalUrl, alias } = req.body || {};

    if (!validateUrl(originalUrl)) {
        return res.status(400).json({
            error: {
                code: 'INVALID_REQUEST',
                message: 'Некоректна оригінальна адреса'
            }
        });
    }

    let code = alias || generateCode();

    if (
        typeof code !== 'string' ||
        !/^[A-Za-z0-9_-]{3,32}$/.test(code)
    ) {
        return res.status(400).json({
            error: {
                code: 'INVALID_REQUEST',
                message: 'Некоректний короткий код'
            }
        });
    }

    if (['api', 'docs'].includes(code.toLowerCase())) {
        return res.status(409).json({
            error: {
                code: 'ALIAS_TAKEN',
                message: 'Цей alias зарезервований'
            }
        });
    }

    try {
        const row = await db.one(
            `INSERT INTO links (code, original_url)
             VALUES ($1, $2)
             RETURNING *`,
            [code, originalUrl]
        );

        res
            .status(201)
            .location(`${BASE_URL}/api/links/${code}`)
            .json(formatLink(row));

    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({
                error: {
                    code: 'ALIAS_TAKEN',
                    message: 'Такий короткий код уже використовується'
                }
            });
        }

        throw error;
    }
});

app.get('/api/links/:code', async (req, res) => {
    const row = await db.oneOrNone(
        'SELECT * FROM links WHERE code = $1',
        [req.params.code]
    );

    if (!row) {
        return res.status(404).json({
            error: {
                code: 'NOT_FOUND',
                message: 'Посилання не знайдено'
            }
        });
    }

    res.json(formatLink(row));
});

app.patch('/api/links/:code', async (req, res) => {
    const { originalUrl } = req.body || {};

    if (!validateUrl(originalUrl)) {
        return res.status(400).json({
            error: {
                code: 'INVALID_REQUEST',
                message: 'Некоректна оригінальна адреса'
            }
        });
    }

    const row = await db.oneOrNone(
        `UPDATE links
         SET original_url = $2
         WHERE code = $1
         RETURNING *`,
        [req.params.code, originalUrl]
    );

    if (!row) {
        return res.status(404).json({
            error: {
                code: 'NOT_FOUND',
                message: 'Посилання не знайдено'
            }
        });
    }

    res.json(formatLink(row));
});

app.delete('/api/links/:code', async (req, res) => {
    const result = await db.result(
        'DELETE FROM links WHERE code = $1',
        [req.params.code]
    );

    if (result.rowCount === 0) {
        return res.status(404).json({
            error: {
                code: 'NOT_FOUND',
                message: 'Посилання не знайдено'
            }
        });
    }

    res.status(204).end();
});

app.get('/:code', async (req, res) => {
    const row = await db.oneOrNone(
        `UPDATE links
         SET clicks = clicks + 1
         WHERE code = $1
         RETURNING original_url`,
        [req.params.code]
    );

    if (!row) {
        return res.status(404).json({
            error: {
                code: 'NOT_FOUND',
                message: 'Посилання не знайдено'
            }
        });
    }

    res.redirect(302, row.original_url);
});

app.get('/api/links', async (req, res) => {
    const rows = await db.any(
        'SELECT * FROM links ORDER BY created_at DESC'
    );

    res.json(rows.map(formatLink));
});

app.use((err, req, res, next) => {
    console.error(err);

    res.status(500).json({
        error: {
            code: 'INTERNAL_ERROR',
            message: 'Внутрішня помилка сервера'
        }
    });
});

app.listen(PORT, () => {
    console.log(`Сервер запущено на порту ${PORT}`);
});