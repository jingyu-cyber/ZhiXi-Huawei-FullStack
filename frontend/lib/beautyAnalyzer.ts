export type BeautyGender = "female" | "male";

export const BEAUTY_SCENES = [
  "校园上课",
  "求职面试",
  "答辩汇报",
  "约会出街",
  "职场通勤",
  "运动健身",
  "晚宴派对",
  "旅行出游",
] as const;

export interface OutfitRecommendation {
  id: number;
  style: string;
  scene: string;
  weather: string;
  items: string[];
  color: string;
  tempBand: "炎热" | "舒适" | "偏凉" | "寒冷";
}

export interface MakeupRecommendation {
  name: string;
  style: string;
  match: string;
  color: string;
  highlights: string;
}

export interface BeautyAnalysisResult {
  skinTone: string;
  brightnessLabel: string;
  faceShape: string;
  recommendedTrend: MakeupRecommendation;
  recommendations: MakeupRecommendation[];
  lightingTip: string;
}

export const DOUYIN_MAKEUP_TRENDS: MakeupRecommendation[] = [
  {
    name: "纯欲蜜桃妆",
    match: "圆脸型",
    style: "清甜元气 · 水光腮红",
    color: "#ec4899",
    highlights: "眼尾轻扫粉橘色调，鼻尖与苹果肌斜向提亮，弱化圆润感。",
  },
  {
    name: "轻欧美混血妆",
    match: "长脸型",
    style: "立体修容 · 温柔大地",
    color: "#8b5cf6",
    highlights: "强调横向眉眼与下颌微收阴影，平衡纵向比例。",
  },
  {
    name: "韩系水光肌",
    match: "鹅蛋脸",
    style: "通透底妆 · 原生好气色",
    color: "#06b6d4",
    highlights: "保留自然微光泽底妆，细长平缓弯眉搭配玫瑰豆沙唇釉。",
  },
  {
    name: "日杂透明感",
    match: "菱形脸",
    style: "柔和颧骨 · 雾面柔焦",
    color: "#f59e0b",
    highlights: "颧骨外侧轻扫柔雾修容，面中提亮并搭配杏仁奶茶唇色。",
  },
];

export const MALE_GROOMING_TRENDS: MakeupRecommendation[] = [
  {
    name: "干净素颜控油打底",
    match: "圆脸型",
    style: "清爽哑光 · 视觉收轮廓",
    color: "#38bdf8",
    highlights: "T 区控油轻拍素颜乳，修整清晰有峰感的自然剑眉，拉长立体感。",
  },
  {
    name: "清冷韩系修眉轻妆",
    match: "长脸型",
    style: "自然平直眉 · 润唇提气色",
    color: "#8b5cf6",
    highlights: "修除杂毛保留平直自然眉型，极薄遮瑕修饰黑眼圈，搭配哑光无色润唇膏。",
  },
  {
    name: "职场利落精神仪容",
    match: "鹅蛋脸",
    style: "端正眉骨 · 通透服帖",
    color: "#06b6d4",
    highlights: "洁面保湿后薄涂轻润控油隔离，鼻梁微提亮与利落鬓角碎发彰显精气神。",
  },
  {
    name: "少年感自然定妆",
    match: "菱形脸",
    style: "柔和骨相 · 清爽定妆",
    color: "#10b981",
    highlights: "眉间距微调拉宽，局部斑痘点涂遮瑕并轻拍透明散粉，拒绝假白厚重感。",
  },
];

export function getTrendsForGender(gender: BeautyGender = "female"): MakeupRecommendation[] {
  return gender === "male" ? MALE_GROOMING_TRENDS : DOUYIN_MAKEUP_TRENDS;
}

export function computeBmiSummary(heightCm: number, weightKg: number): {
  bmi: number | null;
  label: string;
} {
  if (!Number.isFinite(heightCm) || !Number.isFinite(weightKg) || heightCm <= 80 || weightKg <= 20) {
    return { bmi: null, label: "填写身高与体重后自动测算" };
  }
  const hM = heightCm / 100;
  const bmi = Number((weightKg / (hM * hM)).toFixed(1));
  if (bmi < 18.5) return { bmi, label: `BMI ${bmi} · 偏轻盈体型，可优先尝试叠穿或廓形质感单品` };
  if (bmi < 24) return { bmi, label: `BMI ${bmi} · 均衡体型，绝大多数版型均能轻松驾驭` };
  return { bmi, label: `BMI ${bmi} · 舒展稳重体型，推荐利落垂坠剪裁与顺色拉伸线条` };
}

const SCENE_EXTRA_ITEM: Record<string, Record<BeautyGender, string>> = {
  求职面试: { female: "得体通勤小耳钉/简约腕表（面试加分）", male: "简约金属腕表与整洁领口细节" },
  答辩汇报: { female: "浅色提气色西装小领口配饰", male: "利落领口与清爽短发定型" },
  约会出街: { female: "氛围感锁骨链/小巧单肩包", male: "淡雅木质调随身香水/质感斜挎包" },
  职场通勤: { female: "轻便大容量托特包/舒适通勤鞋", male: "极简双肩包或公文手提包" },
  运动健身: { female: "速干发带/轻量运动水壶", male: "吸汗头带/运动蓝牙耳机" },
  晚宴派对: { female: "珍珠/金属质感晚宴耳饰与手拿包", male: "挺括腕表与干净皮面鞋履" },
  旅行出游: { female: "防晒墨镜/解放双手斜挎包", male: "偏光墨镜/轻便机能随身包" },
};

export function generateOutfitsForWeather(
  temp: number,
  condition: string,
  isRain: boolean,
  scene = "校园上课",
  gender: BeautyGender = "female"
): OutfitRecommendation[] {
  const weatherLabel = `${Math.round(temp)}°C ${condition}${isRain ? " 🌧" : ""}`;

  let list: OutfitRecommendation[];
  if (gender === "male") {
    if (temp >= 28) {
      list = [
        {
          id: 1,
          style: "清爽短袖",
          scene,
          weather: weatherLabel,
          items: ["重磅纯棉落肩短袖", "浅灰亚麻直筒五分裤", "透气网面运动鞋", "简约帆布斜挎包"],
          color: "#06b6d4",
          tempBand: "炎热",
        },
        {
          id: 2,
          style: "轻熟学院",
          scene,
          weather: weatherLabel,
          items: ["冰丝翻领 Polo 衫", "垂坠九分休闲西裤", "小白鞋", "金属指针腕表"],
          color: "#6366f1",
          tempBand: "炎热",
        },
        {
          id: 3,
          style: "活力运动",
          scene,
          weather: weatherLabel,
          items: ["凉感速干运动短袖", "弹力透气训练短裤", "缓震慢跑鞋", "空顶运动帽"],
          color: "#10b981",
          tempBand: "炎热",
        },
        {
          id: 4,
          style: "美式街头",
          scene,
          weather: weatherLabel,
          items: ["水洗炭黑重磅 T 恤", "宽松工装多袋短裤", "板鞋", "尼龙机能包"],
          color: "#8b5cf6",
          tempBand: "炎热",
        },
      ];
    } else if (temp >= 18) {
      list = [
        {
          id: 1,
          style: "商务微正式",
          scene,
          weather: weatherLabel,
          items: ["免烫牛津纺长袖衬衫", "深灰垂坠直筒西裤", "哑光乐福皮鞋", "窄版皮带"],
          color: "#6366f1",
          tempBand: "舒适",
        },
        {
          id: 2,
          style: "松弛少年感",
          scene,
          weather: weatherLabel,
          items: ["条纹薄针织开衫", "白 T 内搭", "直筒水洗牛仔裤", "复古德训鞋"],
          color: "#f59e0b",
          tempBand: "舒适",
        },
        {
          id: 3,
          style: "清爽运动",
          scene,
          weather: weatherLabel,
          items: ["立领拼接运动薄外套", "纯棉白打底", "束脚运动长裤", "跑鞋"],
          color: "#059669",
          tempBand: "舒适",
        },
        {
          id: 4,
          style: "日系复古",
          scene,
          weather: weatherLabel,
          items: ["卡其工装夹克衬衫", "白色重磅长袖", "宽松直筒卡其裤", "帆布低帮鞋"],
          color: "#38bdf8",
          tempBand: "舒适",
        },
      ];
    } else if (temp >= 11) {
      list = [
        {
          id: 1,
          style: "利落风衣",
          scene,
          weather: weatherLabel,
          items: ["深卡其短/中长风衣", "修身纯色针织打底", "黑色直筒西裤", "切尔西短靴"],
          color: "#8b5cf6",
          tempBand: "偏凉",
        },
        {
          id: 2,
          style: "美拉德叠穿",
          scene,
          weather: weatherLabel,
          items: ["棕调飞行员夹克", "浅灰连帽卫衣", "直筒深色牛仔裤", "复古慢跑鞋"],
          color: "#f59e0b",
          tempBand: "偏凉",
        },
        {
          id: 3,
          style: "学院针织",
          scene,
          weather: weatherLabel,
          items: ["菱格深蓝毛衣马甲", "白衬衫叠穿", "微阔格纹/深色长裤", "德比鞋"],
          color: "#06b6d4",
          tempBand: "偏凉",
        },
        {
          id: 4,
          style: "都市机能",
          scene,
          weather: weatherLabel,
          items: ["轻薄防风软壳夹克", "立领摇粒绒内搭", "修身束脚工装裤", "户外休闲鞋"],
          color: "#0ea5e9",
          tempBand: "偏凉",
        },
      ];
    } else {
      list = [
        {
          id: 1,
          style: "绅士大衣",
          scene,
          weather: weatherLabel,
          items: ["炭黑毛呢中长款大衣", "黑色高领羊绒毛衣", "深灰羊毛直筒裤", "黑色切尔西靴"],
          color: "#8b5cf6",
          tempBand: "寒冷",
        },
        {
          id: 2,
          style: "暖意短羽绒",
          scene,
          weather: weatherLabel,
          items: ["哑光白鸭绒立领羽绒服", "加绒圆领卫衣", "加绒直筒牛仔裤", "厚底保暖跑鞋"],
          color: "#f59e0b",
          tempBand: "寒冷",
        },
        {
          id: 3,
          style: "清洁叠穿",
          scene,
          weather: weatherLabel,
          items: ["藏青廓形棉服外套", "浅米高领毛衣", "深蓝重磅直筒裤", "系带工装靴"],
          color: "#06b6d4",
          tempBand: "寒冷",
        },
        {
          id: 4,
          style: "三合一防风",
          scene,
          weather: weatherLabel,
          items: ["三合一冲锋衣外套", "抓绒保暖立领内胆", "防泼水加绒户外裤", "防滑徒步鞋"],
          color: "#0ea5e9",
          tempBand: "寒冷",
        },
      ];
    }
  } else if (temp >= 28) {
    list = [
      {
        id: 1,
        style: "清凉日常",
        scene,
        weather: weatherLabel,
        items: ["冰丝短袖 T 恤", "亚麻直筒短裤", "透气网面运动鞋", "轻量遮阳帽"],
        color: "#06b6d4",
        tempBand: "炎热",
      },
      {
        id: 2,
        style: "温柔学院",
        scene,
        weather: weatherLabel,
        items: ["雪纺透气衬衫", "高腰 A 字半身裙", "小白鞋", "帆布托特包"],
        color: "#ec4899",
        tempBand: "炎热",
      },
      {
        id: 3,
        style: "活力运动",
        scene,
        weather: weatherLabel,
        items: ["速干圆领短袖", "弹力运动短裤", "防晒冰袖", "缓震跑鞋"],
        color: "#10b981",
        tempBand: "炎热",
      },
      {
        id: 4,
        style: "简约街头",
        scene,
        weather: weatherLabel,
        items: ["落肩纯棉白 T", "轻薄阔腿牛仔裤", "帆布鞋", "墨镜配饰"],
        color: "#8b5cf6",
        tempBand: "炎热",
      },
    ];
  } else if (temp >= 18) {
    list = [
      {
        id: 1,
        style: "轻商务答辩",
        scene,
        weather: weatherLabel,
        items: ["牛津纺长袖衬衫", "垂坠西装直筒裤", "乐福鞋", "简约金属表"],
        color: "#6366f1",
        tempBand: "舒适",
      },
      {
        id: 2,
        style: "松弛休闲",
        scene,
        weather: weatherLabel,
        items: ["薄款针织开衫", "纯棉白打底", "九分牛仔裤", "德训鞋"],
        color: "#f59e0b",
        tempBand: "舒适",
      },
      {
        id: 3,
        style: "元气运动",
        scene,
        weather: weatherLabel,
        items: ["立领运动卫衣", "弹力束脚长裤", "轻量慢跑鞋", "斜挎随身包"],
        color: "#059669",
        tempBand: "舒适",
      },
      {
        id: 4,
        style: "文艺复古",
        scene,
        weather: weatherLabel,
        items: ["细格纹长袖衬衫", "卡其工装半裙", "复古帆布鞋", "编织帆布袋"],
        color: "#ec4899",
        tempBand: "舒适",
      },
    ];
  } else if (temp >= 11) {
    list = [
      {
        id: 1,
        style: "通勤风衣",
        scene,
        weather: weatherLabel,
        items: ["卡其中长薄风衣", "修身长袖针织", "垂坠直筒长裤", "乐福单鞋"],
        color: "#8b5cf6",
        tempBand: "偏凉",
      },
      {
        id: 2,
        style: "校园叠穿",
        scene,
        weather: weatherLabel,
        items: ["圆领卫衣", "防风立领夹克", "直筒牛仔裤", "复古跑鞋"],
        color: "#f59e0b",
        tempBand: "偏凉",
      },
      {
        id: 3,
        style: "温柔开衫",
        scene,
        weather: weatherLabel,
        items: ["坑条针织开衫", "纯棉高支打底", "A字毛呢半裙", "切尔西短靴"],
        color: "#ec4899",
        tempBand: "偏凉",
      },
      {
        id: 4,
        style: "轻户外防风",
        scene,
        weather: weatherLabel,
        items: ["轻量软壳防风衣", "速干长袖内搭", "工装束脚裤", "徒步鞋"],
        color: "#0ea5e9",
        tempBand: "偏凉",
      },
    ];
  } else {
    list = [
      {
        id: 1,
        style: "冬季御寒",
        scene,
        weather: weatherLabel,
        items: ["高领羊绒针织衫", "厚款毛呢大衣", "加绒直筒长裤", "加绒短靴"],
        color: "#8b5cf6",
        tempBand: "寒冷",
      },
      {
        id: 2,
        style: "暖意羽绒",
        scene,
        weather: weatherLabel,
        items: ["轻量白鸭绒短羽绒", "抓绒连帽卫衣", "防风牛仔裤", "保暖运动鞋"],
        color: "#f59e0b",
        tempBand: "寒冷",
      },
      {
        id: 3,
        style: "优雅大衣",
        scene,
        weather: weatherLabel,
        items: ["双面呢长款大衣", "条纹高领打底", "羊绒阔腿长裤", "皮质托特包"],
        color: "#ec4899",
        tempBand: "寒冷",
      },
      {
        id: 4,
        style: "机能防风",
        scene,
        weather: weatherLabel,
        items: ["三合一冲锋外套", "保暖抓绒内胆", "防泼水工装裤", "防滑徒步鞋"],
        color: "#0ea5e9",
        tempBand: "寒冷",
      },
    ];
  }

  const sceneBonus = SCENE_EXTRA_ITEM[scene]?.[gender];
  return list.map((o) => {
    const items = [...o.items];
    if (sceneBonus && !items.includes(sceneBonus)) items.push(sceneBonus);
    if (isRain) items.push("便携折叠雨伞", "防泼水外搭/鞋履");
    return { ...o, items };
  });
}

export function classifySkinToneAndFace(
  avgR: number,
  avgG: number,
  avgB: number,
  aspectRatio: number,
  gender: BeautyGender = "female"
): BeautyAnalysisResult {
  const luma = 0.299 * avgR + 0.587 * avgG + 0.114 * avgB;
  const warmth = avgR - avgB;

  let skinTone = "自然中性皮";
  if (luma >= 185 && warmth <= 18) {
    skinTone = "冷白透亮皮";
  } else if (warmth > 28) {
    skinTone = luma >= 150 ? "暖黄蜜桃皮" : "健康暖麦皮";
  } else if (luma < 120) {
    skinTone = "小麦健康肤";
  }

  const brightnessLabel =
    luma >= 175 ? "光线充足通透" : luma >= 115 ? "自然柔和采光" : "环境光偏暗，建议补光";

  let faceShape = "鹅蛋脸";
  if (aspectRatio >= 1.15) {
    faceShape = "圆脸型";
  } else if (aspectRatio <= 0.72) {
    faceShape = "长脸型";
  } else if (aspectRatio < 0.85) {
    faceShape = "菱形脸";
  }

  const pool = getTrendsForGender(gender);
  const recommendedTrend = pool.find((t) => t.match === faceShape) || pool[2] || pool[0];

  const recommendations = [
    recommendedTrend,
    ...pool.filter((t) => t.name !== recommendedTrend.name).slice(0, 2),
  ];

  const lightingTip =
    luma < 115
      ? "画面偏暗，建议靠近窗边自然光拍摄并选择略高明度底妆。"
      : `当前采光与色彩均衡，非常契合「${recommendedTrend.name}」的妆面质感。`;

  return {
    skinTone,
    brightnessLabel,
    faceShape,
    recommendedTrend,
    recommendations,
    lightingTip,
  };
}

export interface BodyShapeResult {
  bodyShape: string;
  heightTier: string;
  summary: string;
}

export function classifyBodyShape(
  heightCm: number,
  weightKg: number,
  bustCm?: number,
  waistCm?: number,
  hipCm?: number
): BodyShapeResult {
  const h = Number.isFinite(heightCm) && heightCm > 80 ? heightCm : 0;
  const w = Number.isFinite(weightKg) && weightKg > 20 ? weightKg : 0;
  const bmi = h && w ? Number((w / ((h / 100) ** 2)).toFixed(1)) : null;

  const heightTier = !h ? "中等身高" : h < 160 ? "小个子" : h >= 170 ? "高挑身材" : "中等身高";
  const b = bustCm && Number.isFinite(bustCm) && bustCm > 40 ? bustCm : 0;
  const wa = waistCm && Number.isFinite(waistCm) && waistCm > 35 ? waistCm : 0;
  const hi = hipCm && Number.isFinite(hipCm) && hipCm > 45 ? hipCm : 0;

  let bodyShape = "均衡标准型";
  let summary = "身型比例均衡，适合高亮腰线与简洁剪裁";
  if (b && wa && hi) {
    const whr = wa / hi;
    if (Math.abs(b - hi) <= 5 && whr <= 0.76 && b - wa >= 16) {
      bodyShape = "沙漏型身材";
      summary = "腰臀曲线清晰，适合收腰剪裁与轻柔贴合单品";
    } else if (hi - b >= 5 && whr <= 0.8) {
      bodyShape = "梨形身材";
      summary = "下半身略丰盈、肩腰纤细，适合高腰 A 字裙与上浅下深视觉拉升";
    } else if (b - hi >= 5) {
      bodyShape = "倒三角身材";
      summary = "肩背线条舒展，适合 V 领上装与阔腿裤/伞裙平衡量感";
    } else if (whr >= 0.85 || wa >= Math.min(b, hi) - 8) {
      bodyShape = "苹果型身材";
      summary = "中段量感明显，适合 V 领露锁骨与 H 型垂坠外套拉长比例";
    } else {
      bodyShape = "H型直筒身材";
      summary = "肩腰臀宽度接近，适合用腰带、短上衣或叠穿打造腰线层次";
    }
  } else if (bmi !== null) {
    if (bmi < 18.5) {
      bodyShape = "纤细轻盈型";
      summary = "身姿轻盈，可通过叠穿、柔和廓形与浅色调增加视觉丰盈感";
    } else if (bmi >= 24) {
      bodyShape = "丰润舒展型";
      summary = "身形大方舒展，推荐顺色垂直线条、硬挺垂坠外套与立体修容";
    }
  }

  return { bodyShape, heightTier, summary };
}
