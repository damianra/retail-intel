// Own request logging (~no morgan): one line per request — method,
// url, status and ms. Without it, container logs only show the listen.
export const requestLogger = (req, res, next) => {
  const t0 = Date.now();
  res.on('finish', () => {
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - t0}ms`);
  });
  next();
};
