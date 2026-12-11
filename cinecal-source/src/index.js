export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/poster/") && request.method === "GET") {
      const id = decodeURIComponent(url.pathname.slice(8));

      if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
        return new Response("Not found", { status: 404 });
      }

      try {
        // Serve from Cloudflare's edge cache first: Google Drive is only hit once per poster.
        const cache = caches.default;
        const cacheKey = new Request(url.origin + url.pathname, { method: "GET" });
        const hit = await cache.match(cacheKey);
        if (hit) return hit;

        const driveUrl =
          "https://drive.google.com/uc?export=view&id=" +
          encodeURIComponent(id);

        const imageResponse = await fetch(driveUrl);

        if (!imageResponse.ok) {
          return new Response("Google Drive image fetch failed", { status: 502 });
        }

        const contentType = imageResponse.headers.get("Content-Type") || "";

        if (!contentType.startsWith("image/")) {
          return new Response("Google Drive did not return an image", { status: 502 });
        }

        const out = new Response(imageResponse.body, {
          headers: {
            "Content-Type": contentType,
            // poster ids never change content, so browsers and the edge can keep them for a year
            "Cache-Control": "public, max-age=31536000, immutable"
          }
        });
        ctx.waitUntil(cache.put(cacheKey, out.clone()));
        return out;
      } catch (error) {
        return new Response("Poster error: " + error.message, { status: 502 });
      }
    }

    if (url.pathname === "/api/recent" && request.method === "GET") {
      // Latest ratings/reviews on approved movies only.
      let rows = [];
      try {
        ({ results: rows } = await env.DB.prepare(
          "SELECT r.rowid AS rid, r.score, r.comment, r.name, r.created, m.id AS movie_id " +
          "FROM ratings r JOIN movies m ON m.id=r.movie_id WHERE m.status='approved' " +
          "ORDER BY r.created DESC LIMIT 12"
        ).all());
      } catch (e) {}
      return json({ data: rows });
    }

    if (url.pathname === "/api/movies" && request.method === "GET") {
      let results;
      try {
        ({ results } = await env.DB.prepare(
          "SELECT id,title,date,genre,poster,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited," + RATING_COLS + " FROM movies WHERE status='approved' ORDER BY date ASC,title ASC"
        ).all());
      } catch (e) {
        // ratings table not created yet: keep the app working without ratings
        ({ results } = await env.DB.prepare(
          "SELECT id,title,date,genre,poster,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited,NULL AS avg,0 AS votes FROM movies WHERE status='approved' ORDER BY date ASC,title ASC"
        ).all());
      }
      return json({ data: results });
    }

    if (url.pathname === "/api" && request.method === "POST") {
      try {
        const payload = await request.json();
        const args = Array.isArray(payload.args) ? payload.args : [];
        const data = await dispatch(payload.action, args, env, ctx, url.origin);
        return json({ ok: true, data });
      } catch (error) {
        return json({ ok: false, error: error?.message || "Server error" }, 400);
      }
    }

    if (url.pathname === "/api" || url.pathname === "/api/movies") {
      return new Response("Method not allowed", { status: 405 });
    }

    return env.ASSETS.fetch(request);
  }
};

const RATING_COLS =
  "(SELECT ROUND(AVG(r.score),1) FROM ratings r WHERE r.movie_id=movies.id) AS avg," +
  "(SELECT COUNT(*) FROM ratings r WHERE r.movie_id=movies.id) AS votes";

const VOTER_RE = /^[a-zA-Z0-9-]{8,64}$/;

// Every row of one weekly series: "<base> - Episode N".
async function episodeSiblings(base, env) {
  const { results } = await env.DB.prepare(
    "SELECT id,title FROM movies WHERE title LIKE ? ESCAPE '\\'"
  ).bind(base.replace(/[\\%_]/g, "\\$&") + " - Episode %").all();
  return results.filter(x => { const h = /^(.*) - Episode (\d+)$/.exec(x.title); return h && h[1] === base; });
}

// Average, vote count, this voter's own rating, and the latest written reviews.
async function reviewData(movieId, voter, env) {
  const stats = await env.DB.prepare(
    "SELECT ROUND(AVG(score),1) AS avg, COUNT(*) AS votes FROM ratings WHERE movie_id=?"
  ).bind(movieId).first();

  const { results } = await env.DB.prepare(
    "SELECT rowid AS rid, score, comment, name, created FROM ratings WHERE movie_id=? AND comment<>'' ORDER BY created DESC LIMIT 50"
  ).bind(movieId).all();

  let mine = null;
  if (VOTER_RE.test(voter)) {
    mine = await env.DB.prepare(
      "SELECT score, comment, name FROM ratings WHERE movie_id=? AND voter=?"
    ).bind(movieId, voter).first();
  }

  return { avg: stats?.avg ?? null, votes: stats?.votes || 0, mine: mine || null, list: results };
}

// Released = release date is today or earlier (+14h slack so every timezone works).
function releasedLimit() {
  return new Date(Date.now() + 14 * 3600 * 1000).toISOString().slice(0, 10);
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function checkAdmin(pass, env) {
  if (!env.ADMIN_PASSCODE || pass !== env.ADMIN_PASSCODE) {
    throw new Error("Wrong passcode");
  }
}

function cleanMovie(movie) {
  const title = String(movie?.title || "").trim().slice(0, 80);
  const date = String(movie?.date || "");

  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Title and date are required");
  }

  return {
    title,
    date,
    genre: String(movie?.genre || "").trim().slice(0, 500)
  };
}

// Uploads a poster to Google Drive and returns the file ID.
// (Deleting posters from Drive is done manually.)
async function savePoster(data, env) {
  if (!data || typeof data !== "string" || !data.startsWith("data:image/")) {
    return "";
  }

  if (data.length > 400000) throw new Error("Poster is too large");

  if (!env.GDRIVE_UPLOAD_URL || !env.GDRIVE_UPLOAD_TOKEN) {
    throw new Error("Google Drive settings are missing");
  }

  const match = data.match(
    /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/
  );

  if (!match) throw new Error("Unsupported poster format");

  const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
  if (bytes.byteLength > 300000) throw new Error("Poster is too large");

  const response = await fetch(env.GDRIVE_UPLOAD_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: env.GDRIVE_UPLOAD_TOKEN,
      image: data
    })
  });

  if (!response.ok) throw new Error("Google Drive upload failed");

  const result = await response.json();

  if (!result.ok || !result.id) {
    throw new Error(result.error || "Google Drive upload failed");
  }

  return result.id;
}

async function addMovie(movie, posterData, status, by, env) {
  const m = cleanMovie(movie);
  const poster = await savePoster(posterData, env);
  const id = crypto.randomUUID();

  await env.DB.prepare(
    "INSERT INTO movies (id,title,date,genre,poster,status,by,created) VALUES (?,?,?,?,?,?,?,?)"
  ).bind(
    id, m.title, m.date, m.genre, poster, status, by,
    new Date().toISOString()
  ).run();

  return true;
}

async function notifyTelegram(movie, hasPoster, origin, env, extra) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    console.error("Telegram settings are missing!");
    return;
  }

  try {
    const message =
      (extra ? "\u{2B50} New Review of a Released Movie\n\n" : "\u{1F3AC} New Movie Suggestion\n\n") +
      "Title: " + movie.title + "\n" +
      "Release Date: " + movie.date + "\n" +
      (movie.genre ? "Genre: " + movie.genre + "\n" : "") +
      "Poster: " + (hasPoster ? "Yes" : "No") +
      (extra ? "\n" + extra : "") +
      "\n\nReview: " + origin;

    const response = await fetch(
      "https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: message })
      }
    );

    const result = await response.json();

    if (!response.ok || !result.ok) {
      throw new Error(result.description || "Telegram notification failed");
    }
  } catch (error) {
    console.error("Telegram Error:", error.message);
  }
}

async function dispatch(action, args, env, ctx, origin) {
  switch (action) {
    case "submitMovie": {
      const pending = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM movies WHERE status='pending'"
      ).first();

      if ((pending?.n || 0) >= 200) {
        throw new Error("Too many pending suggestions right now");
      }

      const suggested = cleanMovie(args[0]);
      const saved = await addMovie(args[0], args[1], "pending", "visitor", env);
      ctx.waitUntil(notifyTelegram(suggested, !!args[1], origin, env));
      return saved;
    }

    // Visitors (or admin) add an already-released movie together with their first review.
    // Visitor entries wait for approval; admin entries are published right away.
    case "submitReview": {
      const adminPass = String(args[6] || "");
      const isAdmin = adminPass !== "";
      if (isAdmin) checkAdmin(adminPass, env);

      let voter = String(args[2] || "");
      if (!VOTER_RE.test(voter)) voter = crypto.randomUUID();
      const score = Math.round(Number(args[3]));
      const comment = String(args[4] || "").trim().slice(0, 400);
      const name = String(args[5] || "").trim().slice(0, 30);

      if (!(score >= 1 && score <= 10)) throw new Error("Rating must be between 1 and 10");
      if (!args[1]) throw new Error("Add a poster for the movie");

      // Release date is optional: 1900-01-01 means "unknown".
      const m = cleanMovie({ ...(args[0] || {}), date: args[0]?.date || "1900-01-01" });
      if (m.date > releasedLimit()) {
        throw new Error("Only movies that have already released can be added here");
      }

      if (!isAdmin) {
        const pending = await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM movies WHERE status='pending'"
        ).first();
        if ((pending?.n || 0) >= 200) throw new Error("Too many pending suggestions right now");
      }

      const dup = await env.DB.prepare(
        "SELECT id FROM movies WHERE lower(title)=lower(?)"
      ).bind(m.title).first();
      if (dup) throw new Error("This movie is already on CineCal or waiting for approval");

      const poster = await savePoster(args[1], env);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO movies (id,title,date,genre,poster,status,by,created) VALUES (?,?,?,?,?,?,?,?)"
        ).bind(id, m.title, m.date, m.genre, poster, isAdmin ? "approved" : "pending", isAdmin ? "admin" : "visitor", now),
        env.DB.prepare(
          "INSERT INTO ratings (movie_id,voter,score,comment,name,created) VALUES (?,?,?,?,?,?)"
        ).bind(id, voter, score, comment, name, now)
      ]);

      if (!isAdmin) {
        ctx.waitUntil(notifyTelegram(
          m, !!args[1], origin, env,
          "Rating: " + score + "/10" + (comment ? "\nComment: " + comment : "")
        ));
      }

      return { id };
    }

    // Anyone can press "I'm excited" once per device. Press again to undo.
    // Later, when login exists, pass the user id instead of the device id.
    case "toggleExcited": {
      const movieId = String(args[0] || "");
      const voter = String(args[1] || "");

      if (!/^[a-zA-Z0-9-]{8,64}$/.test(voter)) throw new Error("Invalid voter");

      const movie = await env.DB.prepare(
        "SELECT id FROM movies WHERE id=? AND status='approved'"
      ).bind(movieId).first();

      if (!movie) throw new Error("Movie not found");

      const existing = await env.DB.prepare(
        "SELECT 1 AS x FROM excited WHERE movie_id=? AND voter=?"
      ).bind(movieId, voter).first();

      if (existing) {
        await env.DB.prepare(
          "DELETE FROM excited WHERE movie_id=? AND voter=?"
        ).bind(movieId, voter).run();
      } else {
        await env.DB.prepare(
          "INSERT INTO excited (movie_id,voter,created) VALUES (?,?,?)"
        ).bind(movieId, voter, new Date().toISOString()).run();
      }

      const total = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM excited WHERE movie_id=?"
      ).bind(movieId).first();

      return { excited: !existing, count: total?.n || 0 };
    }

    // Read ratings + written reviews for one released movie.
    case "getReviews": {
      const movieId = String(args[0] || "");
      const movie = await env.DB.prepare(
        "SELECT id FROM movies WHERE id=? AND status='approved'"
      ).bind(movieId).first();
      if (!movie) throw new Error("Movie not found");
      return reviewData(movieId, String(args[1] || ""), env);
    }

    // One rating (1-10) per device per movie. Rating again updates it.
    case "rateMovie": {
      const movieId = String(args[0] || "");
      const voter = String(args[1] || "");
      const score = Math.round(Number(args[2]));
      const comment = String(args[3] || "").trim().slice(0, 400);
      const name = String(args[4] || "").trim().slice(0, 30);

      if (!VOTER_RE.test(voter)) throw new Error("Invalid voter");
      if (!(score >= 1 && score <= 10)) throw new Error("Rating must be between 1 and 10");

      const movie = await env.DB.prepare(
        "SELECT id FROM movies WHERE id=? AND status='approved' AND date<=?"
      ).bind(movieId, releasedLimit()).first();
      if (!movie) throw new Error("This movie can't be rated yet");

      await env.DB.prepare(
        "INSERT INTO ratings (movie_id,voter,score,comment,name,created) VALUES (?,?,?,?,?,?) " +
        "ON CONFLICT(movie_id,voter) DO UPDATE SET score=excluded.score, " +
        // Name and comment are locked once given; they can only be filled if they were empty.
        "comment=CASE WHEN ratings.comment<>'' THEN ratings.comment ELSE excluded.comment END, " +
        "name=CASE WHEN ratings.name<>'' THEN ratings.name ELSE excluded.name END, " +
        "created=CASE WHEN ratings.comment='' AND excluded.comment<>'' THEN excluded.created ELSE ratings.created END"
      ).bind(movieId, voter, score, comment, name, new Date().toISOString()).run();

      return reviewData(movieId, voter, env);
    }

    // Admin only: remove an inappropriate review.
    case "adminDeleteReview": {
      checkAdmin(args[0], env);
      await env.DB.prepare(
        "DELETE FROM ratings WHERE rowid=? AND movie_id=?"
      ).bind(Number(args[1]), String(args[2] || "")).run();
      return true;
    }

    // Admin only: fix an inappropriate reviewer name. Rating and comment are never edited.
    case "adminEditReviewName": {
      checkAdmin(args[0], env);
      await env.DB.prepare(
        "UPDATE ratings SET name=? WHERE rowid=? AND movie_id=?"
      ).bind(String(args[3] || "").trim().slice(0, 30), Number(args[1]), String(args[2] || "")).run();
      return true;
    }

    case "adminList": {
      checkAdmin(args[0], env);

      const { results } = await env.DB.prepare(
        "SELECT id,title,date,genre,poster,status,created,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited," + RATING_COLS + " FROM movies ORDER BY created DESC"
      ).all()
        .catch(() => env.DB.prepare(
          "SELECT id,title,date,genre,poster,status,created,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited,NULL AS avg,0 AS votes FROM movies ORDER BY created DESC"
        ).all());

      return results;
    }

    case "adminAdd":
      checkAdmin(args[0], env);
      return addMovie(args[1], args[2], "approved", "admin", env);

    // Admin only: weekly series. One poster upload, then one movie row per episode,
    // titled "<Name> - Episode N". args: pass, movie, posterData, count, dates[], existingId.
    // dates[] holds one date per episode (the admin can change any of them); without it every
    // episode is 7 days after the previous one. With existingId, that movie becomes Episode 1.
    case "adminAddSeries": {
      checkAdmin(args[0], env);

      const base = String(args[1]?.title || "").trim().slice(0, 60);
      const count = Math.floor(Number(args[3]));
      const existingId = String(args[5] || "");
      if (!base) throw new Error("Title and date are required");
      if (!(count >= 2 && count <= 52)) throw new Error("Episodes must be between 2 and 52");

      const first = cleanMovie({ ...args[1], title: base + " - Episode 1" });

      let dates;
      if (Array.isArray(args[4])) {
        dates = args[4].map(String);
        if (dates.length !== count || dates.some(d => !/^\d{4}-\d{2}-\d{2}$/.test(d))) {
          throw new Error("Every episode needs a valid date");
        }
        dates[0] = first.date;
      } else {
        const [y, mo, d] = first.date.split("-").map(Number);
        dates = Array.from({ length: count }, (_, i) =>
          new Date(Date.UTC(y, mo - 1, d + 7 * i)).toISOString().slice(0, 10));
      }

      const dup = await env.DB.prepare(
        "SELECT id FROM movies WHERE lower(title)=lower(?) AND id<>?"
      ).bind(first.title, existingId).first();
      if (dup) throw new Error("This series is already on CineCal");

      let current = null;
      if (existingId) {
        current = await env.DB.prepare("SELECT id,poster FROM movies WHERE id=?").bind(existingId).first();
        if (!current) throw new Error("Movie not found");
      }

      const uploaded = await savePoster(args[2], env);
      const poster = uploaded || (current ? current.poster : "");
      const now = new Date().toISOString();
      const stmts = [];

      for (let i = 0; i < count; i++) {
        const title = base + " - Episode " + (i + 1);
        if (i === 0 && current) {
          stmts.push(env.DB.prepare(
            "UPDATE movies SET title=?,date=?,genre=?,poster=? WHERE id=?"
          ).bind(title, dates[0], first.genre, poster, existingId));
        } else {
          stmts.push(env.DB.prepare(
            "INSERT INTO movies (id,title,date,genre,poster,status,by,created) VALUES (?,?,?,?,?,?,?,?)"
          ).bind(crypto.randomUUID(), title, dates[i], first.genre, poster, "approved", "admin", now));
        }
      }

      await env.DB.batch(stmts);
      return { count };
    }

    // Admin only: a show whose seasons are already out. Creates "<Name> - Season N" rows that all
    // share one poster, so every season gets its own rating and its own reviews.
    // args: pass, movie, posterData, count, existingId.
    // existingId named "<Name>" becomes Season 1. If it is already "<Name> - Season K",
    // only the missing seasons up to count are added (nothing existing is overwritten).
    case "adminAddSeasons": {
      checkAdmin(args[0], env);

      const count = Math.floor(Number(args[3]));
      const existingId = String(args[4] || "");
      if (!(count >= 2 && count <= 30)) throw new Error("Seasons must be between 2 and 30");

      const first = cleanMovie({ ...(args[1] || {}), date: args[1]?.date || "1900-01-01" });
      const hit = /^(.*) - Season (\d+)$/.exec(first.title);
      const base = (hit ? hit[1] : first.title).trim().slice(0, 60);
      if (!base) throw new Error("Title and date are required");
      if (hit && Number(hit[2]) > count) throw new Error("Total seasons must be at least " + hit[2]);

      let current = null;
      if (existingId) {
        current = await env.DB.prepare("SELECT id,poster,status FROM movies WHERE id=?").bind(existingId).first();
        if (!current) throw new Error("Movie not found");
      }

      const { results: have } = await env.DB.prepare(
        "SELECT id,title FROM movies WHERE title LIKE ? ESCAPE '\\'"
      ).bind(base.replace(/[\\%_]/g, "\\$&") + " - Season %").all();
      const taken = new Map(have.map(x => [x.title.toLowerCase(), x.id]));

      const uploaded = await savePoster(args[2], env);
      const poster = uploaded || (current ? current.poster : "");
      const status = current ? current.status : "approved";
      const now = new Date().toISOString();
      const stmts = [];
      let added = 0;

      for (let i = 1; i <= count; i++) {
        const title = base + " - Season " + i;
        const owner = taken.get(title.toLowerCase());
        const isSelf = current && ((hit && Number(hit[2]) === i) || (!hit && i === 1));

        if (isSelf) {
          if (owner && owner !== current.id) throw new Error('"' + title + '" is already on CineCal');
          stmts.push(env.DB.prepare(
            "UPDATE movies SET title=?,date=?,genre=?,poster=? WHERE id=?"
          ).bind(title, first.date, first.genre, poster, current.id));
        } else if (!owner) {
          stmts.push(env.DB.prepare(
            "INSERT INTO movies (id,title,date,genre,poster,status,by,created) VALUES (?,?,?,?,?,?,?,?)"
          ).bind(crypto.randomUUID(), title, first.date, first.genre, poster, status, "admin", now));
          added++;
        }
      }

      if (stmts.length) await env.DB.batch(stmts);
      return { count, added };
    }

    case "approve": {
      checkAdmin(args[0], env);

      const result = await env.DB.prepare(
        "UPDATE movies SET status='approved' WHERE id=?"
      ).bind(args[1]).run();

      if (!result.meta.changes) throw new Error("Movie not found");
      return true;
    }

    // Used for both "Reject" and "Delete movie".
    // Only the database record is removed. The poster file stays in
    // Google Drive and is deleted manually.
    case "remove": {
      checkAdmin(args[0], env);

      const row = await env.DB.prepare(
        "SELECT id,title,poster FROM movies WHERE id=?"
      ).bind(args[1]).first();

      if (!row) throw new Error("Movie not found");

      await env.DB.prepare("DELETE FROM movies WHERE id=?").bind(args[1]).run();
      await env.DB.prepare("DELETE FROM excited WHERE movie_id=?").bind(args[1]).run();
      await env.DB.prepare("DELETE FROM ratings WHERE movie_id=?").bind(args[1]).run().catch(() => {});

      if (row.poster) {
        console.log("Removed movie '" + row.title + "'. Delete this Drive file manually, ID: " + row.poster);
      }

      return true;
    }

    case "adminUpdate": {
      checkAdmin(args[0], env);

      const m = cleanMovie(args[2]);

      // args[5] === true: release EVERY episode of this series on the date in the form.
      const sameDay = args[5] === true;
      if (sameDay && (m.date === "1900-01-01" || m.date >= "9000-01-01")) {
        throw new Error("Choose a real release date first");
      }

      const current = await env.DB.prepare(
        "SELECT title,poster FROM movies WHERE id=?"
      ).bind(args[1]).first();

      if (!current) throw new Error("Movie not found");

      const uploaded = await savePoster(args[3], env);

      await env.DB.prepare(
        "UPDATE movies SET title=?,date=?,genre=?,poster=? WHERE id=?"
      ).bind(
        m.title, m.date, m.genre,
        uploaded || current.poster, args[1]
      ).run();

      // Optional: copy this poster and genre to every episode of the same series.
      if (args[4] === true) {
        const hit = /^(.*) - Episode (\d+)$/.exec(m.title);
        if (hit) {
          const { results: sibs } = await env.DB.prepare(
            "SELECT id,title FROM movies WHERE title LIKE ? ESCAPE '\\'"
          ).bind(hit[1].replace(/[\\%_]/g, "\\$&") + " - Episode %").all();
          const stmts = sibs
            .filter(x => { const h = /^(.*) - Episode (\d+)$/.exec(x.title); return h && h[1] === hit[1]; })
            .map(x => env.DB.prepare("UPDATE movies SET poster=?,genre=? WHERE id=?")
              .bind(uploaded || current.poster, m.genre, x.id));
          if (stmts.length) await env.DB.batch(stmts);
        }
      }

      // Optional: put every episode of this series on one day (undo for "every week").
      if (sameDay) {
        const hit = /^(.*) - Episode (\d+)$/.exec(m.title);
        if (hit) {
          const sibs = await episodeSiblings(hit[1], env);
          const stmts = sibs.map(x => env.DB.prepare("UPDATE movies SET date=? WHERE id=?").bind(m.date, x.id));
          if (stmts.length) await env.DB.batch(stmts);
        }
      }

      if (uploaded && current.poster) {
        console.log("Poster replaced for '" + current.title + "'. Delete the old Drive file manually, ID: " + current.poster);
      }

      return true;
    }

    default:
      throw new Error("Unknown action");
  }
}
