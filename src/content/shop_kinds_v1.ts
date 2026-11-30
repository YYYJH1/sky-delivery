// 菜系按地图店铺编号排列，业务候选和订单备注共用。
export const SHOP_DISH_KINDS_V1 = [
  'noodle', 'riceNoodle', 'riceBowl', 'malatang', 'dumpling', 'friedRice', 'pancake',
  'sweetSoup', 'noodle', 'riceNoodle', 'dumpling', 'riceBowl', 'sweetSoup', 'pancake',
  'coffee', 'coffee', 'riceBowl', 'riceBowl', 'noodle', 'friedRice',
  'grill', 'pancake', 'malatang', 'grill', 'riceNoodle', 'dumpling', 'sweetSoup', 'friedRice',
  'pancake', 'sweetSoup', 'grill', 'riceBowl',
  'riceBowl', 'sweetSoup', 'noodle', 'friedRice',
] as const;

export type DishKind = (typeof SHOP_DISH_KINDS_V1)[number];
