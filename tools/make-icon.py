# 依据 icon.svg 主题，用 Pillow 自绘 180x180 市场图标：云 + 向上备份箭头。
# 纯本地生成，不读取宿主/用户数据。
from PIL import Image, ImageDraw
import os

S = 180
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
mask = Image.new("L", (S, S), 0)
md = ImageDraw.Draw(mask)

# 标准云形：底部横条 + 三个圆（左上小、中上大、右中）
md.rounded_rectangle([34, 92, 148, 132], radius=20, fill=255)
md.ellipse([38, 72, 96, 130], fill=255)     # 左圆
md.ellipse([70, 52, 134, 116], fill=255)    # 中上大圆
md.ellipse([108, 70, 156, 126], fill=255)   # 右圆

# 渐变 #6366F1 -> #0EA5A4，自上而下
def lerp(a, b, t): return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))
c0, c1 = (0x63, 0x66, 0xF1), (0x0E, 0xA5, 0xA4)
grad = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(grad)
for y in range(S):
    t = y / float(S)
    gd.line([(0, y), (S, y)], fill=lerp(c0, c1, t) + (255,))
img.paste(grad, (0, 0), mask)

# 白色向上箭头（备份/上传语义），画在云中央
d = ImageDraw.Draw(img)
W = 255
# 箭杆
d.rounded_rectangle([86, 84, 96, 122], radius=5, fill=(255, 255, 255, W))
# 箭头三角（顶点朝上）
d.polygon([(91, 68), (108, 90), (74, 90)], fill=(255, 255, 255, W))

out = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "assets", "icon-180.png"))
os.makedirs(os.path.dirname(out), exist_ok=True)
img.save(out, "PNG")
print(out)
print(img.size)
