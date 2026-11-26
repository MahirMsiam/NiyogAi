export async function register() {
  // Next sets NEXT_RUNTIME; the worker and DB pool exist only in the Node.js server runtime.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startBackground } = await import('./shared/container');
    await startBackground();
  }
}
