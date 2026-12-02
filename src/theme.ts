export type AppThemeId =
  | "qnote-pure"
  | "qnote-iris"
  | "qnote-sage"
  | "qnote-rose"
  | "qnote-dark";

export type AppThemePreset = {
  id: AppThemeId;
  name: string;
  desc: string;
  isDark?: boolean;
  preview: {
    sidebar: string;
    canvas: string;
    accent: string;
    tint: string;
    ink: string;
  };
};

export const APP_THEMES: ReadonlyArray<AppThemePreset> = [
  {
    id: "qnote-pure",
    name: "沉静石墨",
    desc: "纯白画布 · 石墨墨色 · 柔和靛蓝",
    preview: {
      sidebar: "#FBFBFB",
      canvas: "#FFFFFF",
      accent: "#4F6BED",
      tint: "#EEF1FD",
      ink: "#181A20",
    },
  },
  {
    id: "qnote-iris",
    name: "暮光紫",
    desc: "全白画布 · 优雅鸢尾",
    preview: {
      sidebar: "#F8F7FC",
      canvas: "#FFFFFF",
      accent: "#635BFF",
      tint: "#F1EFFF",
      ink: "#1A1826",
    },
  },
  {
    id: "qnote-sage",
    name: "清透青",
    desc: "全白画布 · 清雅翡翠",
    preview: {
      sidebar: "#F6F9F8",
      canvas: "#FFFFFF",
      accent: "#16805B",
      tint: "#EAF6F0",
      ink: "#16211C",
    },
  },
  {
    id: "qnote-rose",
    name: "樱雾粉",
    desc: "全白画布 · 浆果玫瑰",
    preview: {
      sidebar: "#FAF7F9",
      canvas: "#FFFFFF",
      accent: "#C83E6B",
      tint: "#FCEEF3",
      ink: "#23171D",
    },
  },
  {
    id: "qnote-dark",
    name: "静谧夜",
    desc: "深邃石墨 · 柔和冰蓝",
    isDark: true,
    preview: {
      sidebar: "#1B1E25",
      canvas: "#14161B",
      accent: "#60A5FA",
      tint: "#232B3A",
      ink: "#ECEDF1",
    },
  },
];

const THEME_STORAGE_KEY = "qingji.theme.v1";

export function loadAppTheme(): AppThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) {
      // 兼容历史版本的主题 id：只取横线后的后缀（pure / iris / sage / rose / dark），
      // 新旧值都能归一，读到旧值就地写回新值
      const suffix = raw.includes("-")
        ? raw.slice(raw.lastIndexOf("-") + 1)
        : raw;
      const id = `qnote-${suffix}` as AppThemeId;
      if (APP_THEMES.some((t) => t.id === id)) {
        if (id !== raw) {
          localStorage.setItem(THEME_STORAGE_KEY, id);
        }
        return id;
      }
    }
  } catch {
    // Ignore storage errors
  }
  return "qnote-pure";
}

export function saveAppTheme(theme: AppThemeId): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors
  }
}

export function applyAppTheme(theme: AppThemeId): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
}
