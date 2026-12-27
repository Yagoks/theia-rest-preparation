// Keeps the Spell Book module in step with the character sheet, which is where the players prepare spells.
// - Spell Book stores its own list of prepared spells (flags.spell-book.preparedSpellsByClass), which nothing updates when
//   a spell is prepared on the sheet. Here every change on the sheet rewrites that list; the sheet itself is never touched.
// - Its "Spell Management Available" window after a rest is turned off, because this module's own window opens instead.
//   That Spell Book setting belongs to each browser, so every client sets it for itself.

const ID = "theia-rest-preparation";
const BOOK = "spell-book";
const SETTING = "syncSpellBook";
const DELAY = 500;
const timers = new Map();

const enabled = () => game.modules.get(BOOK)?.active && game.settings.get(ID, SETTING);
const keyOf = (identifier, spell) => `${identifier}:${spell._stats?.compendiumSource ?? spell.flags?.core?.sourceId ?? spell.uuid}`;

/** The class a spell on the sheet is prepared with, or null (feats, species, subclass spells...). */
function classOf(spell, config) {
  const source = spell.system.sourceItem;
  if (!source) return config.unassignedClass ?? null;
  if (source.startsWith("class:")) return source.slice(6);
  return Object.entries(config.classes ?? {}).find(([, rule]) => (rule?.additionalSources ?? []).includes(source))?.[0] ?? null;
}

/** Rewrite Spell Book's prepared list from the sheet. Cantrips stay as Spell Book has them. Returns the classes changed. */
export async function syncSpellBook(actor) {
  const lists = actor?.flags?.[BOOK]?.preparedSpellsByClass;
  if (!lists || Array.isArray(lists) || !actor.isOwner) return [];
  const config = actor.getFlag("world", "theiaRestPreparation") ?? {};
  const prepared = actor.itemTypes.spell.filter(s => s.system.level > 0 && s.system.prepared === 1 && !s.flags?.dnd5e?.cachedFor);
  const updates = {}, changed = [];
  for (const [identifier, keys] of Object.entries(lists)) {
    const current = Array.isArray(keys) ? keys : [];
    const cantrips = [];
    for (const key of current) {
      const uuid = key.slice(key.indexOf(":") + 1);
      const level = fromUuidSync(uuid, { strict: false })?.system?.level ?? (await fromUuid(uuid).catch(() => null))?.system?.level;
      if (level === 0) cantrips.push(key);
    }
    const next = [...new Set([...cantrips, ...prepared.filter(s => classOf(s, config) === identifier).map(s => keyOf(identifier, s))])];
    if (next.length === current.length && next.every(key => current.includes(key))) continue;
    updates[`flags.${BOOK}.preparedSpellsByClass.${identifier}`] = next;
    changed.push(identifier);
  }
  if (changed.length) await actor.update(updates);
  return changed;
}

/** One sync per burst of changes, on the client that made them. */
function queue(item, userId) {
  const actor = item.actor;
  if (userId !== game.user.id || item.type !== "spell" || actor?.type !== "character" || !enabled()) return;
  clearTimeout(timers.get(actor.uuid));
  timers.set(actor.uuid, setTimeout(() => {
    timers.delete(actor.uuid);
    syncSpellBook(actor).catch(error => console.error(ID, error));
  }, DELAY));
}

Hooks.once("init", () => {
  game.settings.register(ID, SETTING, {
    name: "Spell Book follows the character sheet",
    hint: "Spells prepared on the sheet update the Spell Book module's own list, and Spell Book's window after a rest is turned off for everyone.",
    scope: "world", config: true, type: Boolean, default: true, requiresReload: true
  });
});

Hooks.once("ready", async () => {
  if (game.system.id !== "dnd5e" || !enabled()) return;
  Hooks.on("updateItem", (item, changes, options, userId) => {
    if (changes.system?.prepared !== undefined || changes.system?.sourceItem !== undefined) queue(item, userId);
  });
  Hooks.on("createItem", (item, options, userId) => { if (item.system.prepared) queue(item, userId); });
  Hooks.on("deleteItem", (item, options, userId) => { if (item.system.prepared) queue(item, userId); });
  const prompt = "disableLongRestSwapPrompt";
  if (game.settings.settings.has(`${BOOK}.${prompt}`) && !game.settings.get(BOOK, prompt)) await game.settings.set(BOOK, prompt, true);
});
