import { Router } from "express";

const router = Router();

router.get("/:z/:x/:y.png", async (req, res) => {
  const { z, x, y } = req.params;
  if (![z, x, y].every((value) => /^\d+$/.test(value))) {
    res.status(400).json({ error: "Invalid tile coordinates" });
    return;
  }

  const zoom = Number(z);
  const tileX = Number(x);
  const tileY = Number(y);
  const tileCount = 2 ** zoom;
  if (zoom > 19 || tileX >= tileCount || tileY >= tileCount) {
    res.status(400).json({ error: "Map tile coordinates are out of range" });
    return;
  }

  let response: Response;
  try {
    response = await fetch(
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zoom}/${tileY}/${tileX}`,
    );
  } catch (error) {
    console.error("Map tile upstream request failed", { z, x, y, error });
    res.status(502).json({ error: "Map tile upstream unavailable" });
    return;
  }

  if (!response.ok) {
    res.status(response.status).end();
    return;
  }

  res.setHeader("Content-Type", response.headers.get("content-type") ?? "image/jpeg");
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.send(Buffer.from(await response.arrayBuffer()));
});

export default router;
