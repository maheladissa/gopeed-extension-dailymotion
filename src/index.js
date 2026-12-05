import { resolveDailymotion } from './resolver.js';

gopeed.events.onResolve(async (ctx) => {
  const res = await resolveDailymotion(ctx.req.url, {
    req: ctx.req,
    settings: gopeed.settings || {},
    storage: gopeed.storage,
    logger: gopeed.logger,
    fetch: globalThis.fetch,
  });

  if (res) {
    ctx.res = res;
  }
});
