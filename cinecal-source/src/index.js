export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname === "/api/movies") {
      try { await ensureSchema(env); }
      catch (error) { return json({ ok: false, error: "Database setup failed" }, 500); }
    }

    if (url.pathname.startsWith("/poster/") && request.method === "GET") {
      const id = decodeURIComponent(url.pathname.slice(8));

      if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
        return new Response("Not found", { status: 404 });
      }

      try {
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

        return new Response(imageResponse.body, {
          headers: {
            "Content-Type": contentType,
            "Cache-Control": "public, max-age=3600"
          }
        });
      } catch (error) {
        return new Response("Poster error: " + error.message, { status: 502 });
      }
    }

    if (url.pathname === "/api/movies" && request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id,title,date,genre,poster,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited,(SELECT ROUND(AVG(rating),1) FROM reviews r WHERE r.movie_id=movies.id) AS avg,(SELECT COUNT(*) FROM reviews r WHERE r.movie_id=movies.id) AS rcount FROM movies WHERE status='approved' ORDER BY date ASC,title ASC"
      ).all();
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

// Creates the reviews table automatically the first time the Worker runs.
let schemaPromise = null;
function ensureSchema(env) {
  if (!schemaPromise) {
    schemaPromise = env.DB.batch([
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, movie_id TEXT NOT NULL, voter TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', rating INTEGER NOT NULL, comment TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, updated TEXT NOT NULL)"
      ),
      env.DB.prepare(
        "CREATE UNIQUE INDEX IF NOT EXISTS reviews_movie_voter ON reviews (movie_id, voter)"
      )
    ]).catch(error => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

function cleanVoter(value) {
  const voter = String(value || "");
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(voter)) throw new Error("Invalid voter");
  return voter;
}

function cleanReview(review) {
  const rating = Number(review?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
    throw new Error("Choose a rating from 1 to 10");
  }
  return {
    rating,
    name: String(review?.name || "").trim().slice(0, 30),
    comment: String(review?.comment || "").trim().slice(0, 600)
  };
}

// Latest possible "today" anywhere on Earth (UTC+14), so nobody is blocked by timezone.
function releasedCutoff() {
  return new Date(Date.now() + 14 * 3600 * 1000).toISOString().slice(0, 10);
}

// One review per device per movie. Sending again updates the old one.
async function saveReview(movieId, voter, review, env) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO reviews (id,movie_id,voter,name,rating,comment,created,updated) VALUES (?,?,?,?,?,?,?,?) " +
    "ON CONFLICT(movie_id,voter) DO UPDATE SET name=excluded.name,rating=excluded.rating,comment=excluded.comment,updated=excluded.updated"
  ).bind(
    crypto.randomUUID(), movieId, voter,
    review.name, review.rating, review.comment, now, now
  ).run();
}

async function reviewStats(movieId, env) {
  const s = await env.DB.prepare(
    "SELECT ROUND(AVG(rating),1) AS avg, COUNT(*) AS n FROM reviews WHERE movie_id=?"
  ).bind(movieId).first();
  return { avg: s?.n ? s.avg : null, count: s?.n || 0 };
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

  return id;
}

async function notifyTelegram(movie, hasPoster, origin, env, review) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    console.error("Telegram settings are missing!");
    return;
  }

  try {
    const message =
      "\u{1F3AC} New Movie Suggestion\n\n" +
      "Title: " + movie.title + "\n" +
      "Release Date: " + movie.date + "\n" +
      (movie.genre ? "Genre: " + movie.genre + "\n" : "") +
      "Poster: " + (hasPoster ? "Yes" : "No") +
      (review ? "\nRating: " + review.rating + "/10" + (review.comment ? "\nReview: " + review.comment.slice(0, 200) : "") : "") +
      "\n\nOpen: " + origin;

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

      // Optional review sent together with the movie: args[2] = review, args[3] = device id.
      let review = null, voter = null;
      if (args[2]) {
        review = cleanReview(args[2]);
        voter = cleanVoter(args[3]);
        if (suggested.date > releasedCutoff()) {
          throw new Error("Reviews are only for released movies");
        }
      }

      const newId = await addMovie(args[0], args[1], "pending", "visitor", env);
      if (review) await saveReview(newId, voter, review, env);
      ctx.waitUntil(notifyTelegram(suggested, !!args[1], origin, env, review));
      return true;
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

    case "adminList": {
      checkAdmin(args[0], env);

      const { results } = await env.DB.prepare(
        "SELECT id,title,date,genre,poster,status,created,(SELECT COUNT(*) FROM excited e WHERE e.movie_id=movies.id) AS excited,(SELECT ROUND(AVG(rating),1) FROM reviews r WHERE r.movie_id=movies.id) AS avg,(SELECT COUNT(*) FROM reviews r WHERE r.movie_id=movies.id) AS rcount FROM movies ORDER BY created DESC"
      ).all();

      return results;
    }

    case "adminAdd": {
      checkAdmin(args[0], env);

      let review = null, voter = null;
      if (args[3]) {
        review = cleanReview(args[3]);
        voter = cleanVoter(args[4]);
      }

      const newId = await addMovie(args[1], args[2], "approved", "admin", env);
      if (review) await saveReview(newId, voter, review, env);
      return true;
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
      await env.DB.prepare("DELETE FROM reviews WHERE movie_id=?").bind(args[1]).run();

      if (row.poster) {
        console.log("Removed movie '" + row.title + "'. Delete this Drive file manually, ID: " + row.poster);
      }

      return true;
    }

    case "adminUpdate": {
      checkAdmin(args[0], env);

      const m = cleanMovie(args[2]);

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

      if (uploaded && current.poster) {
        console.log("Poster replaced for '" + current.title + "'. Delete the old Drive file manually, ID: " + current.poster);
      }

      return true;
    }

    // ===== Reviews & ratings (1 to 10) =====
    case "getReviews": {
      const movieId = String(args[0] || "");
      const voter = String(args[1] || "");

      const movie = await env.DB.prepare(
        "SELECT id FROM movies WHERE id=? AND status='approved'"
      ).bind(movieId).first();

      if (!movie) throw new Error("Movie not found");

      const { results } = await env.DB.prepare(
        "SELECT id,voter,name,rating,comment,created FROM reviews WHERE movie_id=? ORDER BY created DESC LIMIT 100"
      ).bind(movieId).all();

      const distRows = await env.DB.prepare(
        "SELECT rating, COUNT(*) AS n FROM reviews WHERE movie_id=? GROUP BY rating"
      ).bind(movieId).all();

      const dist = Array(10).fill(0);
      for (const row of distRows.results) {
        if (row.rating >= 1 && row.rating <= 10) dist[row.rating - 1] = row.n;
      }

      const mine = /^[a-zA-Z0-9-]{8,64}$/.test(voter)
        ? await env.DB.prepare(
            "SELECT rating,name,comment FROM reviews WHERE movie_id=? AND voter=?"
          ).bind(movieId, voter).first()
        : null;

      const stats = await reviewStats(movieId, env);

      return {
        reviews: results.map(r => ({
          id: r.id,
          name: r.name,
          rating: r.rating,
          comment: r.comment,
          created: r.created,
          mine: !!mine && r.voter === voter
        })),
        dist,
        avg: stats.avg,
        count: stats.count,
        mine: mine || null
      };
    }

    case "submitReview": {
      const movieId = String(args[0] || "");
      const voter = cleanVoter(args[1]);
      const review = cleanReview(args[2]);

      const movie = await env.DB.prepare(
        "SELECT id,date FROM movies WHERE id=? AND status='approved'"
      ).bind(movieId).first();

      if (!movie) throw new Error("Movie not found");
      if (movie.date > releasedCutoff()) {
        throw new Error("This movie has not been released yet");
      }

      await saveReview(movieId, voter, review, env);
      return reviewStats(movieId, env);
    }

    // A visitor deletes their own review.
    case "deleteMyReview": {
      const movieId = String(args[0] || "");
      const voter = cleanVoter(args[1]);

      await env.DB.prepare(
        "DELETE FROM reviews WHERE movie_id=? AND voter=?"
      ).bind(movieId, voter).run();

      return reviewStats(movieId, env);
    }

    // Admin removes any review (spam, abuse).
    case "adminRemoveReview": {
      checkAdmin(args[0], env);

      const row = await env.DB.prepare(
        "SELECT movie_id FROM reviews WHERE id=?"
      ).bind(args[1]).first();

      if (!row) throw new Error("Review not found");

      await env.DB.prepare("DELETE FROM reviews WHERE id=?").bind(args[1]).run();
      return reviewStats(row.movie_id, env);
    }

    default:
      throw new Error("Unknown action");
  }
}
