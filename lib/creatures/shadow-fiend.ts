import { MonsterItemIconEnum } from "../config/item";
import { CHARM_TARGET_LISTS } from "../config/presets/charm-presets";
import { SPELLS } from "../config/spells/spell-database";
import actionFactory from "../src/factories/action.factory";
import effectFactory from "../src/factories/effect.factory";
import responseFactory from "../src/factories/response.factory";
import triggerFactory from "../src/factories/trigger.factory";
import { ScriptTarget } from "../src/model/constants";
import { Creature } from "../src/model/creature/creature";
import type { CreatureDataItems } from "../src/model/creature/data";
import type { CreatureEntry } from "../src/model/creature/entry";
import { JEWEL_SLOTS } from "../src/model/creature/item";
import { CreatureKin, kinOf } from "../src/model/creature/kin";
import { SimpleEntry } from "../src/model/creature/simple-entry";
import { Durations } from "../src/model/game-data/durations";
import { PartialCustomCode } from "../src/model/script/script";
import {
  CharmTypeEnum,
  EffectDispelResistanceEnum,
  EffectStatisticModifierEnum,
  EffectTargetEnum,
  EffectTimingEnum,
  ItemAbilityPrimaryTypeEnum,
  ItemAbilitySecondaryTypeEnum,
  ItemAbilityTargetEnum,
  ItemAbilityTypeEnum,
  ItemCategoryEnum,
  SaveTypeEnum,
  SpellTypeEnum,
} from "../src/model/spell-item/effect.enums";
import { EffectTypeEnum } from "../src/model/spell-item/effect.type";
import { EntryEnum } from "./entry";
import { KinEnum } from "./kin";
import { addLeap, leapAttackEffects } from "./leap";
import { MonsterEnum } from "./monster";
import { addQuasiRealDamage } from "./quasi-real";
import { ShadeKin, shadePowers } from "./shade/kin";
import { createClaws } from "./types/undead";

enum Ids {
  Leap,
  MagicJar,
  MagicJarBackfire,
  DrainingTouch,
  DemishadowLeap,
}

/**
 * Shadow fiends are at their best in darkness, where they are always met in the game: AC 1, +2 to
 * hit and half damage from every attack (the brighter AC and damage don't apply). Immune to fire,
 * cold and electricity whatever the light. Turned as "special" undead, though fiends of the Lower
 * Planes and not undead.
 */
export function shadowFiend(entry: CreatureEntry<Creature>, shadeKin: ShadeKin): Creature {
  const fiend = entry.create({
    monster: MonsterEnum.ShadowFiend,
    name: "monster.shadowFiend.name",
    files: [],
    data: {
      level1: 7,
      bonusHp: 3,
      strength: 13,
      dexterity: 14,
      constitution: 12,
      intelligence: 11,
      wisdom: 12,
      charisma: 8,
      ac: 1, // darkness (dim light 5, bright light 9)
      apr: 3,
      xpv2e: 2000,
      alignment: "CHAOTIC_EVIL",
      morale: 15,
      general: "MONSTER",
      race: "SHADOW",
      class: "SHADOW",
      gender: "NIETHER",
      size: { value: "Medium", tall: true, long: false },
      movement: 12,
      // like shadows, 90% undetectable in dim light or shadows: it surprises those who don't spot it
      hideShadow: 90,
      immunities: ["outsider", "incorporeal"],
      items: {
        remove: ["immune1", "ring95", "ghoul1", "s1-6"],
      },
      script: {
        // Rasaad's quest: its own casting of the game's fear, darkness and magic jar spells
        remove: ["ohrshad1", "O#LLEnem"],
      },
      spells: {
        // darkness 15' radius or fear, once a day: darkness, under which it fights at its best
        memorized: [{ file: SPELLS.Wizard.Darkness15Radius.file, memorizedCount: 1 }],
      },
    },
  });
  fiend.addTrait({
    immunities: ["planarEssence", "fire", "cold", "lightning"],
    effects: [
      // darkness: +2 to attack rolls
      {
        opcode: EffectTypeEnum.Thac0Bonus,
        type: EffectStatisticModifierEnum.Increment,
        value: 2,
      },
      // it sees in its own darkness
      {
        opcode: EffectTypeEnum.ProtectionFromSpell,
        resource: SPELLS.Wizard.Darkness15Radius.file,
      },
    ],
  });
  fiend.addNaturalWeapon("claws", { diceThrown: 1, diceSize: 6, speed: 5, slot: "WEAPON1" });
  fiend.addNaturalWeapon("jaws", { diceThrown: 1, diceSize: 8, speed: 3, slot: "SHIELD" });
  const fiendLeap = leap(fiend).spell.file;
  const jar = magicJar(fiend);
  fiend.setBehavior({
    restHeal: true,
    abilities: {
      entries: [
        // a hidden fiend springs before anything else: casting would reveal it first
        { abilityId: Ids.Leap, insertFirst: true },
        { abilityId: Ids.MagicJar },
      ],
    },
    customCodes: [WAIT_HIDDEN],
  });
  fiend.turnedAsUndead = true;
  fiend.turnAs = "special";
  fiend.setAdjustments([{ files: ["SDSHADFI"], data: { level1: 12 } }]);
  const elite = eliteEquipment(fiend);
  shadowCreatureVariant(fiend, elite);
  saarixalVariant(fiend, shadeKin);
  demishadowVariant(fiend, { magicJar: jar.file, leap: fiendLeap });
  devilShadeVariant(fiend, elite);
  return fiend;
}

/**
 * The Shadow Creature's Demishadow Monsters (OHRDEMI, two OHRSHFIE for 11 rounds): quasi-real
 * fiends: 40% of the fiend's hit points (it arrives wounded, as its file's 30/50), their own AC.
 * Their attacks deal 40% of its damage (1d2 claws for 1d6, a 1d3 bite for 1d8) to those who see
 * through them, the full damage to those who believe them (one save each, see
 * addQuasiRealDamage). They keep the fiend's trait (its core nature) and its leap (a movement, not
 * a spell) but cast nothing: no darkness nor magic jar. Worth no XP.
 */
function demishadowVariant(fiend: Creature, base: { magicJar: string; leap: string }) {
  // the leap's four claws too: 4d2 for 4d6
  const demishadow = leap(fiend, { id: Ids.DemishadowLeap, diceSize: 2, variantOnly: true });
  const demishadowLeap = demishadow.spell;
  const claws = fiend.addNaturalWeapon("claws", {
    diceThrown: 1,
    diceSize: 2,
    speed: 5,
    slot: null,
  });
  const jaws = fiend.addNaturalWeapon("jaws", { diceThrown: 1, diceSize: 3, speed: 3, slot: null });
  addQuasiRealDamage(
    fiend,
    [
      { weapon: claws, extra: { diceThrown: 1, diceSize: 3 } },
      { weapon: jaws, extra: { diceThrown: 1, diceSize: 4 } },
      { weapon: demishadow.claws, extra: { diceThrown: 4, diceSize: 3 } },
    ],
    11 * Durations.round,
  );
  fiend.variant("Demishadow", {
    data: {
      currentHpPercent: 40,
      items: {
        equipped: [
          { file: claws.file, slot: "WEAPON1" },
          { file: jaws.file, slot: "SHIELD" },
        ],
      },
      spells: {
        removeMemorized: [SPELLS.Wizard.Darkness15Radius.file, base.magicJar, base.leap],
        memorized: [{ file: demishadowLeap.file, memorizedCount: 1 }],
      },
    },
    files: ["OHRSHFIE"],
    adjust: [{ files: ["OHRSHFIE"], summon: true }],
    behavior: {
      abilities: { entries: [{ power: demishadowLeap, insertFirst: true }] },
      customCodes: [APPEAR_FROM_SHADOWS],
    },
  });
}

/**
 * The Shadow Creature and its demishadows rise from the shadows: their own scripts' (OHRSHAD1)
 * visual on creation, OHRSHFIE.VVC
 */
const APPEAR_FROM_SHADOWS: PartialCustomCode = {
  location: "destroyUponDeath",
  type: "insertBefore",
  statements: [
    {
      comment: "Rise from the shadows",
      triggers: [{ name: "OnCreation" }],
      responses: responseFactory.response([
        { name: "SmallWait", params: [5] },
        { name: "CreateVisualEffectObject", params: ["OHRSHFIE", ScriptTarget.myself] },
      ]),
    },
  ],
};

/**
 * What the game's elite fiends (Shadow Creature, Devil Shade) have over an ordinary one, from their
 * files: claws draining a level as a wraith's do (WRAITH1), immunity to acid and to weapons below
 * +2 (IMMUNE2).
 */
function eliteEquipment(fiend: Creature): CreatureDataItems {
  const touch = fiend.addSpell({
    name: "monster.shadowFiend.ability.touch.name",
    description: "monster.shadowFiend.ability.touch.description",
    id: Ids.DrainingTouch,
    secondaryType: ItemAbilitySecondaryTypeEnum.Disabling,
    keywords: ["levelDrain"],
    headers: [
      {
        type: ItemAbilityTypeEnum.Melee,
        range: 5,
        effects: [...effectFactory.levelDrain({ levels: 1 })],
      },
    ],
  });
  const drainingClaws = createClaws(fiend, {
    diceThrown: 1,
    diceSize: 6,
    equipped: false,
    castSpell: { spell: touch.file },
  });
  const eliteTrait = fiend.addItem({
    stringRef: fiend.items.find((i) => i.trait)?.stringRef,
    immunities: ["acid", "plusOneWeapons"],
    effects: [],
    category: ItemCategoryEnum.Rings,
    icon: MonsterItemIconEnum.Traits,
  }).file;
  return {
    remove: ["immune2", "wraith1"],
    equipped: [
      { file: drainingClaws.file, slot: "WEAPON1" },
      { file: eliteTrait, slot: JEWEL_SLOTS },
    ],
  };
}

/**
 * Rasaad's quest boss, a game-only elite shadow fiend, never below its own files: 110 HP, AC -3,
 * THAC0 9, Strength 16, immune to acid and to weapons below +2. It keeps its own Demishadow
 * Monsters (OHRDEMI, summoning two OHRSHFIE). OHRSHAD2 is the neutral one met in dialog: its MINHP1
 * stays, as the story needs it alive. As a boss, one more attack than an ordinary fiend (4: three
 * claws and a bite), its claws draining a level as a wraith's do (its file's WRAITH1).
 */
function shadowCreatureVariant(fiend: Creature, elite: CreatureDataItems) {
  return fiend.variant("Shadow Creature", {
    data: {
      level1: 14, // 115 HP: its file's 110 at least
      ac: 0, // -3 with incorporeal's +3, as its file
      apr: 3, // and the off-hand bite: its file's 4
      strength: 16,
      morale: 18,
      items: elite,
      spells: {
        memorized: [{ file: SPELLS.Innate.ShadowCreatureDemiShadow.file, memorizedCount: 1 }],
      },
    },
    files: ["OHRSHAD1", "OHRSHAD2", "OHRSHAD3"],
    behavior: { customCodes: [APPEAR_FROM_SHADOWS] },
  });
}

/**
 * Devil Shade, a game-only elite shadow fiend (Watcher's Keep, Hexxat's quest, Sellswords), never
 * below its files: 110 HP, AC -3, THAC0 5, 4 attacks, Strength 16. Their scripts' call for two
 * shadow fiends at half HP isn't kept, nor their healing: no power of the fiend, and not a unique
 * boss's.
 */
function devilShadeVariant(fiend: Creature, elite: CreatureDataItems) {
  return fiend.variant("Devil Shade", {
    data: {
      level1: 14, // 115 HP: its files' 110 at least
      ac: 0, // -3 with incorporeal's +3, as its files
      apr: 3, // and the off-hand bite: its files' 4
      strength: 16,
      morale: 20,
      items: elite,
      script: { remove: ["shadfi02", "ohhshfi2"] },
    },
    files: ["SHADFI02", "OHHSHFI2", "O#LLSHAD"],
  });
}

/**
 * Godcall's Saarixal: a shadow fiend, half shade. Its file is a shade's spellbook
 * on a fiend (the Chaos Shadow's, with five Mirror Images), so it wields the shade's shadow images
 * and Shadow Door once a turn in place of its Mirror Image and Shadow Door, and keeps the rest of
 * its book but Dimension Door (its leap does the job). As a boss, never below its file: 67 HP and immune to acid. AC#WSHAF is the neutral one
 * met in dialog; the Night Hag's script creates the hostile AC#WSHA2.
 */
function saarixalVariant(fiend: Creature, shadeKin: ShadeKin) {
  const book: [string, number][] = [
    [SPELLS.Wizard.MagicMissiles.file, 5],
    [SPELLS.Wizard.Fireball.file, 2],
    [SPELLS.Wizard.HoldPerson.file, 1],
    [SPELLS.Wizard.LightningBolt.file, 2],
    [SPELLS.Wizard.PolymorphOther.file, 2],
    [SPELLS.Wizard.SummonShadow.file, 1],
    [SPELLS.Wizard.Cloudkill.file, 1],
    [SPELLS.Wizard.MonsterSummoning5.file, 1],
    [SPELLS.Wizard.WavesOfFatigue.file, 1],
    [SPELLS.Wizard.InvisibleStalker.file, 1],
    [SPELLS.Wizard.GlobeOfInvulnerability.file, 1],
    [SPELLS.Wizard.FleshToStone.file, 1],
  ];
  const powers = shadePowers(shadeKin);
  return fiend.variant("Saarixal", {
    data: {
      level1: 8, // 67 HP: its file's
      resistAcid: 100,
      spells: {
        memorized: [
          ...(powers.spells?.memorized ?? []),
          ...book.map(([file, memorizedCount]) => ({ file, memorizedCount })),
        ],
      },
    },
    files: ["AC#WSHA2", "AC#WSHAF"],
    behavior: {
      abilities: {
        // its openers, as the shade's, before its book: the spell scores would put them late
        entries: [
          { power: shadeKin.shadowImages, insertAfter: Ids.Leap },
          { power: shadeKin.shadowDoor, insertAfter: shadeKin.shadowImages.file },
        ],
      },
    },
  });
}

/**
 * Before any enemy is seen, it waits hidden in the shadows, to surprise those who come near: the
 * generic hide in shadows only runs in a fight. Silent, unlike the fight's: nothing gives it away.
 */
const WAIT_HIDDEN: PartialCustomCode = {
  location: "detectCombat",
  type: "insertAfter",
  statements: [
    {
      comment: "Wait hidden in the shadows",
      triggers: [
        triggerFactory.global("JA_COMBAT", 0),
        { name: "Allegiance", params: [ScriptTarget.myself, "EVILCUTOFF"] },
        { name: "StateCheck", params: [ScriptTarget.myself, "STATE_INVISIBLE"], negation: true },
        { name: "StateCheck", params: [ScriptTarget.myself, "STATE_BLIND"], negation: true },
        triggerFactory.globalTimerExpired("HIDE_SHADOW"),
      ],
      responses: responseFactory.response([
        actionFactory.setGlobalTimer("HIDE_SHADOW", 6),
        { name: "Hide" },
      ]),
    },
  ],
};

/**
 * When it surprises its victim (hidden), it springs on it: it leaps up to 30 feet and strikes with
 * its four claws (1d6 each), but can't bite during the leap.
 */
function leap(
  fiend: Creature,
  {
    id = Ids.Leap,
    diceSize = 6,
    variantOnly = false,
  }: { id?: Ids; diceSize?: number; variantOnly?: boolean } = {},
) {
  // the four claws in one hit
  const claws = fiend.addNaturalWeapon("claws", {
    id,
    diceSize,
    slot: null,
    diceThrown: 4,
    speed: 5,
  });
  const spell = addLeap(fiend, {
    id,
    variantOnly,
    range: 30,
    name: "monster.shadowFiend.ability.leap.name",
    description: "monster.shadowFiend.ability.leap.description",
    effects: leapAttackEffects(claws, "monster.shadowFiend.ability.leap.attack"),
    // hiding again in a fight is rare: its renewal isn't what limits it
    docUsage: "doc.usage.fromHiding",
    triggers: [{ name: "StateCheck", params: [ScriptTarget.myself, "STATE_INVISIBLE"] }],
  });
  return { spell, claws };
}

/**
 * Magic jar, once a week: in the game a domination, as the victim's body serves the fiend. A
 * victim saving vs. spell leaves the fiend stunned (PnP 1d3 rounds, 1 round in the game: a longer
 * pause felt broken): a second after the attempt, a victim that isn't charmed casts the backfire,
 * landing on the fiend. A pause, not a stun: being incorporeal, it is immune to stun (and hold).
 */
function magicJar(fiend: Creature) {
  const backfire = fiend.addSpell({
    id: Ids.MagicJarBackfire,
    name: "monster.shadowFiend.ability.magicJar.name",
    doc: false,
    xpAbility: null,
    headers: [
      {
        type: ItemAbilityTypeEnum.Melee,
        target: ItemAbilityTargetEnum.LivingActor,
        range: 30,
        effects: [
          {
            opcode: EffectTypeEnum.PauseTarget,
            target: EffectTargetEnum.OriginalCaster,
            timing: EffectTimingEnum.InstantLimited,
            duration: Durations.round,
            dispelResistance: EffectDispelResistanceEnum.NaturalNonMagical,
          },
          // PnP's status, though a pause in the game. Its own string: the stun immunity blocks the
          // game's "Stunned" strings (op 267)
          {
            opcode: EffectTypeEnum.DisplayString,
            target: EffectTargetEnum.OriginalCaster,
            stringRef: "monster.shadowFiend.ability.magicJar.stunned",
            timing: EffectTimingEnum.InstantPermanentUntilDeath,
          },
        ],
      },
    ],
  });
  return fiend.addSpell({
    id: Ids.MagicJar,
    name: "monster.shadowFiend.ability.magicJar.name",
    description: "monster.shadowFiend.ability.magicJar.description",
    memorizedCount: 1,
    role: "disable",
    type: SpellTypeEnum.Wizard,
    level: 5,
    primaryType: ItemAbilityPrimaryTypeEnum.Necromancer,
    icon: SPELLS.Wizard.Domination.file,
    secondaryType: ItemAbilitySecondaryTypeEnum.Disabling,
    keywords: ["charm", "magicResistance"],
    headers: [
      {
        type: ItemAbilityTypeEnum.Melee,
        target: ItemAbilityTargetEnum.LivingActor,
        range: 30,
        speed: 1,
        effects: [
          ...effectFactory.charm({
            charmType: CharmTypeEnum.HostileDomination,
            generalType: null,
            duration: 5 * Durations.turn,
            dispelResistance: EffectDispelResistanceEnum.DispelNotBypassResistance,
            saveType: SaveTypeEnum.Spell,
          }),
          {
            opcode: EffectTypeEnum.ApplyEffectsList,
            type: "NOT_CHARMED",
            resource: backfire.file,
            timing: EffectTimingEnum.DelayLimited,
            duration: 1,
          },
        ],
      },
    ],
    ability: {
      targets: CHARM_TARGET_LISTS,
      // once: a forced cast keeps its memorized slot unless removed
      spell: { type: "force", remove: true },
    },
  });
}

export const createShadowFiendEntry = (kins: Map<KinEnum, CreatureKin>) => {
  const kin = kinOf(kins, KinEnum.Shade, ShadeKin);
  return new SimpleEntry(EntryEnum.ShadowFiend, [(entry) => shadowFiend(entry, kin)], kin);
};
