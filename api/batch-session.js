import { resolveProductionBatchAuth } from "./_lib/production-batch-auth.js";
import { countBatchUnits, getSessionContext } from "./_lib/production-batch-store.js";

export default async function handler(req, res) {
  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      res.status(405).json({ error: "Method not allowed." });
      return;
    }

    req.auth = await resolveProductionBatchAuth(req);
    if (req.query?.view === "unitCounts") {
      res.status(200).json(await countBatchUnits({ workspaceId: req.auth.workspaceId }));
      return;
    }
    const context = await getSessionContext(req.auth);
    res.status(200).json(context);
  } catch (error) {
    if (error?.statusCode && error?.expose) {
      res.status(error.statusCode).json({
        error: error.message,
      });
      return;
    }

    res.status(500).json({
      error: "Unable to load the production batch session.",
    });
  }
}
