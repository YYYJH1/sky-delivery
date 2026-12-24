// 让引入它的测试文件整份按试玩版载入。要排在其他 import 之前，版本在模块载入时就定下。
(globalThis as { __SKY_DEMO__?: boolean }).__SKY_DEMO__ = true;

export {};
