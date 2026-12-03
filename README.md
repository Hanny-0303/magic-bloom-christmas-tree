# 魔法开花圣诞树

在雪地里拼起小时候的纸板圣诞树，给它浇水，看松针一点点长出来，再亲手点亮树顶星。

[打开网页开始玩](https://hanny-0303.github.io/magic-bloom-christmas-tree/)

## 怎么玩

1. 点击右上角摄像头，授权后用拇指和食指捏住纸板，依次插上两片，再装上树顶星。左右哪片先插都可以。
2. 做出横向点赞的手势，让水浇到纸板上。松针长满以后，伸出食指挥动或小幅画圈，点亮树顶星和装饰。
3. 成树后，捏住拇指和食指并左右拖动来转树。松手后可以换个位置再捏，接着转。张开另一只手可拉近，握拳回到原构图。
4. 左下角可以更换本机配乐并选择多张照片。成树后，相片会像雪一样循环飘落。点击眼睛图标或张开五指可以进入选片模式。对准相片握拳可放大，再张手放回。你选择的照片和音频均由浏览器在本机处理。

也可以用鼠标拖动物件完成拼装与浇水，按住在场景里挥动触发施法，成树后拖动转树、滚轮缩放。

## 本地运行

在仓库根目录运行 `python3 -m http.server 8000`，在浏览器打开 `http://localhost:8000/`。

手势识别在浏览器使用 MediaPipe Hand Landmarker。其许可证见 [hand/LICENSE](hand/LICENSE)。

## 背景歌曲

首次互动后循环播放《Deck the Halls》，由美国空军乐团与 Singing Sergeants 合唱团演出。左下角也可以换成本机歌曲。录音来源和公版标记见 [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Deck_the_Halls_(USAFB_Concert_Band).ogg)。
