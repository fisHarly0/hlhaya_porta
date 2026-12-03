# Phase 3 开场 · 工作台合流与桌面品牌

集成树以 main@686d7c4 为起点，合入 feat/phase2-ux-polish@505ed05。桌面采用 Concept 14，顶栏与系统托盘采用 04，保留用户保存的顶栏选择。artwork/porta-14.png 与候选 04 的 SVG 是可替换的图标源；scripts/build-brand.py 重建七层 Windows ICO 与托盘四态。

托盘从受鉴权的 Core 活动接口读取聚合状态。优先级依次是待核对回执、待批准、运行中、空闲。关闭窗口到托盘后仍更新，退出取消读数。

验证覆盖会话归档键值脱敏、双树页面、磁盘变更收据、DPAPI 和真实桌面。根 build/typecheck/test、L2 全绿后快进 main，独立对齐项目 AOCI。下一阶段按总单顺序分别开树，009 为 Magpie 渠道/路由组与 CLI 开关，010 为官方受控引擎，011 为 CLI 与只读巡检，012 为 Windows 安装包与脱敏诊断。测试使用 F 盘独立用户环境。
