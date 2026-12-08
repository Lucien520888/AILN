/**
 * Game location catalogue for the editor's spot picker.
 *
 * The mod stores raw vanilla location keys (`$location`) in cards, but shows
 * Chinese labels in the UI. `KNOWN_LOCATIONS` is the extracted set of every
 * `$location` assignment in the game build; the live save's current location is
 * merged in so a newly added map is still selectable.
 */
import { KNOWN_LOCATIONS } from './gate.js';
import { SCENES_BY_LOCATION } from './scenes.generated.js';

/** Chinese labels for locations players actually use as meeting spots. */
export const LOCATION_LABEL: Record<string, string> = {
  town: '城镇', school: '学校', home: '家 / 卧室', temple: '神殿', cabin: '小屋',
  asylum: '精神病院', cafe: '咖啡馆', sewers: '下水道', hospital: '医院',
  adult_shop: '成人用品店', park: '公园', lake: '湖边', wolf_cave: '狼穴',
  strip_club: '脱衣舞俱乐部', pub: '酒吧', brothel: '妓院', pool: '泳池',
  underground: '地下', moor: '荒原', landfill: '垃圾场', forest_shop: '森林商店',
  forest: '森林', museum: '博物馆', arcade: '游戏厅', lake_ruin: '湖畔遗迹',
  alley: '小巷', compound: '庄园', avery_mansion: '艾弗里宅邸', tower: '高塔',
  shopping_centre: '购物中心', flats: '公寓', forest_shop_garden: '森林商店花园',
  old_temple: '旧神殿', police_station: '警察局', farm: '农场', drain: '排水渠',
  alex_cottage: '亚历克斯小屋', riding_school: '骑术学校', docks: '码头',
  alex_farm: '亚历克斯农场', avery_skyscraper: '艾弗里摩天楼',
  pirate_ship: '海盗船', dance_studio: '舞蹈室', estate: '庄园宅邸',
  market: '集市', bog: '沼泽', meadow: '草地', mer_pier: '人鱼码头',
  chalets: '小屋群', studio: '工作室', prison: '监狱', hotel: '酒店',
  tentworld: '帐篷世界', orphanage: '孤儿院', sea: '海边',
  school_rear_courtyard: '学校后院', oak: '橡树', banner: '横幅',
  beach: '海滩', promenade: '滨海大道', blitz: '废墟', castle: '城堡',
  dilapidated_shop: '破旧商店', factory: '工厂', farm_manors: '农庄',
  industrial: '工业区', night_monster_lair: '夜魔巢穴', office: '办公室', spa: '温泉',
};

/** Human label for a location key; falls back to the raw key. */
export function locationLabel(key: string): string {
  return LOCATION_LABEL[key] || key;
}

/** Current `$location` from the live save, if any. */
function currentLocation(): string[] {
  try {
    const V = (window as any)?.SugarCube?.State?.variables;
    const loc = V?.location;
    return typeof loc === 'string' && loc ? [loc] : [];
  } catch {
    return [];
  }
}

/**
 * All selectable location keys: the extracted catalogue plus the live
 * location, de-duplicated. Unlabelled keys are still selectable (shown raw).
 */
export function listLocations(): string[] {
  const live = currentLocation();
  return Array.from(new Set([...live, ...KNOWN_LOCATIONS]));
}

/** Option label for the editor dropdown: "中文名（key）". */
export function locationOptionLabel(key: string): string {
  const label = locationLabel(key);
  return label === key ? key : `${label}（${key}）`;
}

/**
 * Sub-scene passages selectable for a given big location. These are extracted
 * from the game build (navigable scene destinations, not one-off events) so
 * the editor can offer a dropdown instead of asking the user to type a passage
 * keyword. Never throws; returns [] for unknown locations.
 */
export function listScenes(location: string): string[] {
  if (!location) return [];
  return SCENES_BY_LOCATION[location] ?? [];
}
