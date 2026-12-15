// Blog posts published from GitHub issues (src/content/blog/<slug>.md) on the
// Webflow replica, whose pages are saved documents (src/replica/pages/*.html,
// indexed by src/replica/pages-manifest.json and served by [...slug].astro).
//
// - blog/[slug].astro renders each post in a saved post page's document: same
//   head and markup, with the title, meta tags, canonical, date, image and
//   rich text swapped for the post's own.
// - The /blog listing shows published posts first (newest first), then the
//   saved ones, capped at the live list's 100 cards.
//
// Every swap must match exactly once; if a saved page is regenerated with
// different markup the build fails here instead of shipping another post's text.
import { getImage } from "astro:assets";
import { getAllPosts, BLOG_BASE } from "./data/blog";
import { siteInfo } from "../data/site";
import manifest from "../replica/pages-manifest.json";

const TEMPLATE_PATH = `${BLOG_BASE}/5-ways-to-help-prevent-cancer-in-your-pet`;
const LIST_LIMIT = 100;

const docs = import.meta.glob("../replica/pages/*.html", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export type Entry = (typeof manifest)[number];
export const savedPaths = () => new Set(manifest.map((m) => m.path));

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const fmtDate = (d: Date) =>
  d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** Replace exactly one match of `re` (fails the build otherwise). */
function swap(html: string, re: RegExp, to: string | ((m: string, ...g: string[]) => string), what: string): string {
  const n = html.match(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))?.length ?? 0;
  if (n !== 1) throw new Error(`replica blog: expected 1 ${what}, found ${n}`);
  return html.replace(re, to as string);
}

function savedDoc(path: string): { entry: Entry; head: string; body: string } {
  const entry = manifest.find((m) => m.path === path);
  if (!entry) throw new Error(`replica blog: no saved page for ${path}`);
  const [head, body] = docs[`../replica/pages/${entry.file}`].split("\n<!--REPLICA-BODY-->\n");
  return { entry, head, body };
}

type Published = { post: any; img?: string };

export async function publishedPosts(): Promise<Published[]> {
  const posts = await getAllPosts();
  return Promise.all(
    posts.map(async (post) => ({
      post,
      img: post.data.postThumbnail
        ? (await getImage({ src: post.data.postThumbnail, width: 1280, format: "jpg" })).src
        : undefined,
    })),
  );
}

/** The /blog listing body with published posts ahead of the saved ones. */
export async function withPublishedListing(body: string): Promise<string> {
  const posts = await publishedPosts();
  if (!posts.length) return body;
  const wid = body.match(/<div data-w-id="([^"]+)" role="listitem" class="card blog-post w-dyn-item">/)?.[1];
  const cards = posts.map(({ post, img }) => {
    const summary = post.data.postSummary || post.data.metaDescription || "";
    return `<div${wid ? ` data-w-id="${wid}"` : ""} role="listitem" class="card blog-post w-dyn-item"><a href="${BLOG_BASE}/${post.id}" class="blog-post-wrapper w-inline-block">${img ? `<img alt="${esc(post.data.thumbnailAlt || post.data.name)}" src="${img}" class="blog-post-image"/>` : ""}<div class="card-content"><div class="blog-post-date">${fmtDate(post.data.pubDate)}</div><h2 class="blog-post-title">${esc(post.data.name)}</h2><p>${esc(summary)}</p><div class="read-more-wrap"><div class="read-more-link">READ MORE →</div></div></div></a></div>`;
  });
  let out = swap(body, /<div role="list" class="grid-2-columns w-dyn-items">/, (m) => m + cards.join(""), "listing grid");
  // Keep the live list's cap: drop the oldest saved cards past it.
  const CARD = /<div data-w-id="[^"]+" role="listitem" class="card blog-post w-dyn-item">[\s\S]*?<\/a><\/div>/g;
  const all = [...out.matchAll(CARD)];
  for (const m of all.slice(LIST_LIMIT).reverse()) out = out.slice(0, m.index) + out.slice(m.index! + m[0].length);
  return out;
}

/** A published post in the saved post page's document. */
export function blogPostDoc({ post, img }: Published) {
  const rendered: string = post.rendered?.html;
  if (!rendered) throw new Error(`blog/${post.id}: no rendered HTML`);
  const { entry, head: savedHead, body: savedBody } = savedDoc(TEMPLATE_PATH);
  const site = (process.env.SITE_URL || siteInfo.url || "").replace(/\/$/, "");
  const url = `${site}${BLOG_BASE}/${post.id}`;
  const title = post.data.titleTag || post.data.name;
  const desc = post.data.metaDescription || post.data.postSummary || "";
  const ogImg = img ? site + img : "";

  let head = savedHead;
  head = swap(head, /<link rel="canonical" href="[^"]*"\/>/, `<link rel="canonical" href="${url}"/>`, "canonical");
  head = swap(head, /<meta property="og:url" content="[^"]*"\/>/, `<meta property="og:url" content="${url}"/>`, "og:url");
  head = swap(head, /<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`, "<title>");
  for (const [attr, val] of [
    ['name="description"', desc],
    ['property="og:description"', desc],
    ['name="twitter:description"', desc],
    ['property="og:title"', post.data.name],
    ['name="twitter:title"', post.data.name],
  ] as const) {
    head = swap(head, new RegExp(`<meta content="[^"]*" ${attr}/>`), `<meta content="${esc(val)}" ${attr}/>`, attr);
  }
  for (const attr of ['property="og:image"', 'name="twitter:image"']) {
    head = swap(head, new RegExp(`<meta content="[^"]*" ${attr}/>`), ogImg ? `<meta content="${esc(ogImg)}" ${attr}/>` : "", attr);
  }
  head = swap(head, /<meta property="og:type" content="website"\/>/, '<meta property="og:type" content="article"/>', "og:type");

  let body = savedBody;
  body = swap(body, /(<h1 class="hero-title-main">)[^<]*(<\/h1>)/, (_m, a, b) => a + esc(post.data.name) + b, "h1");
  body = swap(body, /(<div class="post-date"><div>)[^<]*(<\/div>)/, (_m, a, b) => a + fmtDate(post.data.pubDate) + b, "date");
  body = swap(
    body,
    /<img [^>]*class="blog-image show"\/>/,
    img ? `<img loading="lazy" alt="${esc(post.data.thumbnailAlt || "")}" src="${img}" class="blog-image show"/>` : "",
    "post image",
  );
  body = swap(
    body,
    /(<div class="blog-rt w-richtext">)[\s\S]*?(<\/div><\/div><\/div><div class="generic-section location-secion">)/,
    (_m, a, b) => a + rendered + b,
    "post body",
  );
  const htmlAttrs = entry.htmlAttrs.replace(/data-wf-item-slug="[^"]*"/, `data-wf-item-slug="${post.id}"`);
  return { head, body, htmlAttrs, bodyAttrs: entry.bodyAttrs };
}
