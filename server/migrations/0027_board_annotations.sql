-- 分档板（tier board）：一屏约 48 张没打过分的图，按模型分预先摆进 5~1 档，用户只动
-- 自己不同意的，一次提交。
--
-- 它快，是因为大多数图不用动 —— 而这正是它危险的地方：没动的图是模型自己的答案，不是
-- 你的判断。2026-11 的 989 张盲打新图里，模型的档位只有 45.6% 与你一致（你和过去的自己
-- 也只有 49.7%），所以"没动"分不出"看过、同意"和"没看"。于是每张图记三种状态之一：
--
--   moved      你把它换了档
--   kept       你明确确认了它摆的这一档（一次点击 / 一次按键）
--   untouched  什么都没发生 —— **不是判断**，任何权重下都不进训练
--
-- 板上的结果**不写 posts.score**。那一列的每个读者（训练导出、留出集、参照图、自洽度）
-- 都默认它是你逐张给出的分；把带着模型答案摆出来的档位混进去，就要靠每个读者各自记得
-- 过滤，漏一个就是静默的自我回灌（annotations.ts 开头讲的是同一件事）。板是一种独立的
-- 观测，只有明确要它的读者才读（SILVA 的 export_rankings.py：只取同一块板内「跨档」的
-- 相对关系，且只进训练、不进留出）。
--
-- 探针：每块板随机约 1/8 的图被故意摆高或摆低一档（shown_tier = model_tier ± 1）。
-- 位移方向是随机的，与图无关，所以「最终档位跟不跟着位移走」直接量出锚定率，不需要
-- 知道这张图的真值：
--
--   alpha = ( mean(final − model | +1) − mean(final − model | −1) ) / 2
--
-- 0 = 每张都是独立判断，1 = 摆哪儿就留哪儿。训练侧按它决定 kept 能信几成；探针攒够
-- 之前，所有板都只存不用。
--
-- model_score 是发牌那一刻的模型分快照：模型会重训，事后再去 post_aesthetic_scores 查
-- 就查不到"当时给你看的是哪一档"了。position 是发牌顺序（档内的呈现顺序），留作
-- 顺序效应审计。post_id 不加外键，和其它标注事件表一样：图删了，判断仍是事实。

CREATE TABLE board_annotations (
    id             INTEGER PRIMARY KEY,
    created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
    deal_id        TEXT    NOT NULL UNIQUE,  -- 发牌时给的 id：同一块板提交两次撞这个约束
    dimension      TEXT    NOT NULL,
    rubric_version TEXT    NOT NULL,
    session_id     TEXT    NOT NULL,
    scorer         TEXT    NOT NULL,         -- 预排用的是谁的分
    strategy       TEXT    NOT NULL,         -- 这一屏是怎么抽的（'artist' = 按目录聚屏）
    probe_share    REAL    NOT NULL,         -- 发牌时的探针比例
    elapsed_ms     INTEGER
);
CREATE INDEX idx_board_annotations_dimension ON board_annotations (dimension);

CREATE TABLE board_annotation_items (
    board_id    INTEGER NOT NULL REFERENCES board_annotations(id) ON DELETE CASCADE,
    position    INTEGER NOT NULL,
    post_id     INTEGER NOT NULL,
    model_score REAL    NOT NULL,
    model_tier  INTEGER NOT NULL CHECK (model_tier BETWEEN 1 AND 5),
    shown_tier  INTEGER NOT NULL CHECK (shown_tier BETWEEN 1 AND 5),
    final_tier  INTEGER NOT NULL CHECK (final_tier BETWEEN 1 AND 5),
    action      TEXT    NOT NULL CHECK (action IN ('moved', 'kept', 'untouched')),
    PRIMARY KEY (board_id, position),
    UNIQUE (board_id, post_id),
    CHECK (abs(shown_tier - model_tier) <= 1),
    -- moved 当且仅当换了档：状态和档位不可能互相矛盾
    CHECK ((action = 'moved') = (final_tier != shown_tier))
);
CREATE INDEX idx_board_annotation_items_post ON board_annotation_items (post_id);
