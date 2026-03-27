"use strict";

const express = require("express");
const crypto = require("crypto");
const { scrape } = require("./scraper");

const app = express();
app.use(express.json());

// Simple auth via API key header
const API_KEY = process.env.SCRAPER_API_KEY;

function requireAuth(req, res, next) {
  if (!API_KEY) return next(); // no key configured → open (dev only)
  if (req.headers["x-api-key"] !== API_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

// In-memory job store
const jobs = new Map();

// POST /scrape — start a scraping job
app.post("/scrape", requireAuth, async (req, res) => {
  const { make, model, line, year } = req.body ?? {};

  if (!make || !model) {
    return res.status(400).json({ error: "make y model son requeridos" });
  }

  const jobId = crypto.randomUUID();
  jobs.set(jobId, { status: "running" });

  // Run scraping in the background
  scrape({ make, model, line, year })
    .then((result) => {
      jobs.set(jobId, { status: "completed", result });
    })
    .catch((err) => {
      console.error(`[job ${jobId}] Error:`, err);
      jobs.set(jobId, { status: "failed", error: err.message });
    });

  res.json({ jobId });
});

// GET /status/:jobId — poll job status
app.get("/status/:jobId", requireAuth, (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: "Job no encontrado" });
  res.json(job);
});

// Health check
app.get("/health", (_req, res) => res.json({ ok: true }));

const PORT = process.env.PORT ?? 3001;
app.listen(PORT, () => {
  console.log(`Scraper server running on port ${PORT}`);
  if (!API_KEY) console.warn("Warning: SCRAPER_API_KEY not set — server is open");
});
