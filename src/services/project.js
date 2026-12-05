'use strict';

const config = require('../config');
const { projectMetrics, personalCalibration } = require('../core/metrics');
const { CODES, isAppError } = require('../core/errors');

const CALIBRATION_SCAN_LIMIT = 50;

function projectOf(context) {
  const extension = (context && context.extension) || {};
  const project = extension.project || {};
  return { id: project.id ? String(project.id) : null, key: project.key || null };
}

/**
 * The project page. Team metrics come from the compact index documents, which
 * are eventually consistent. Personal calibration is computed for the account
 * that asks, from the most recent investigations of the project.
 */
function createProjectService({ store, log = console }) {
  async function metrics({ context, accountId }) {
    const project = projectOf(context);
    if (!project.id && !project.key) return { ok: false, error: { code: CODES.VALIDATION, message: 'This action can only run on a project.' } };
    try {
      const all = await store.listMeta();
      const metas = all.filter((meta) => (project.id && meta.projectId === project.id) || (!project.id && meta.projectKey === project.key));
      const team = projectMetrics(metas);

      const candidates = metas
        .filter((meta) => !meta.demo && meta.issueId)
        .sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')))
        .slice(0, CALIBRATION_SCAN_LIMIT);
      const states = await Promise.all(candidates.map((meta) => store.load(meta.issueId).catch(() => null)));
      const me = personalCalibration(states.filter(Boolean), accountId);

      return { ok: true, project, metrics: { ...team, me, scanned: all.length, scannedCap: config.MAX_INVESTIGATIONS_SCANNED, calibrationScanLimit: CALIBRATION_SCAN_LIMIT } };
    } catch (error) {
      if (isAppError(error)) return { ok: false, error: { code: error.code, message: error.message } };
      if (log && typeof log.error === 'function') log.error('Differential: could not compute project metrics', error);
      return { ok: false, error: { code: CODES.INTERNAL, message: 'The project metrics could not be read. Try again.' } };
    }
  }

  return { metrics };
}

module.exports = { createProjectService, projectOf };
