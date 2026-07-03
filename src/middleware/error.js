export function notFound(_req, res) {
  res.status(404).json({ error: 'Not found' })
}

export function errorHandler(error, _req, res, _next) {
  const status = error.statusCode || 500
  res.status(status).json({
    error: error.message || 'Internal server error',
    details: error.details || undefined,
  })
}
