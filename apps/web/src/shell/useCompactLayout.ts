import { useEffect, useState } from 'react';

const QUERY = '(max-width: 767px), (any-pointer: coarse)';

/** 监听媒体查询；无 matchMedia（测试环境）时返回 fallback。 */
export function useMediaQuery(query: string, fallback = false) {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? fallback);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** 触屏或手机宽度：工作区页面把标题与工具合成一行（平板/手机版）；否则为桌面版。无 matchMedia（测试环境）按桌面处理。 */
export function useCompactLayout() {
  return useMediaQuery(QUERY, false);
}
