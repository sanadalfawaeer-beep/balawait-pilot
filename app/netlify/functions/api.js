'use strict';

/**
 * Netlify Function entry point: wraps the Express app with serverless-http.
 * All dynamic routes are rewritten here from netlify.toml; static assets are served by Netlify's CDN.
 */

const serverless = require('serverless-http');
const { app } = require('../../server');

const handler = serverless(app, { binary: false });
const PREFIX = '/.netlify/functions/api';

function normalizeEvent(event) {
  if (event && typeof event.path === 'string' && event.path.startsWith(PREFIX)) {
    const stripped = event.path.slice(PREFIX.length) || '/';
    return { ...event, path: stripped };
  }
  return event;
}

module.exports.handler = async (event, context) => {
  if (context) context.callbackWaitsForEmptyEventLoop = false;
  return handler(normalizeEvent(event), context);
};
