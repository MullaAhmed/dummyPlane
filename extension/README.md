# Open T3 links in dummyPlane

A small extension for Chrome and Edge. On a T3 Code thread (`https://app.t3.codes/threads/…`) it opens the thread in dummyPlane: click its toolbar button on the thread's page, or right-click a thread link on any page and choose **Open in dummyPlane**. It does nothing until you click.

## Install

1. In dummyPlane, switch on Settings › General › T3 links, so that Windows knows `dummyplane://` links. This needs the installed app.
2. Open `chrome://extensions` (or `edge://extensions`) and switch on **Developer mode**.
3. Choose **Load unpacked** and pick this `extension` folder.
4. The first time, the browser asks whether to open dummyPlane. Allow it.

## What it may do

- `contextMenus`: the right-click entry.
- `https://app.t3.codes/*`: to know when a thread is on screen, for its button.

It reads no page, keeps nothing and sends nothing over the network. It passes on a thread's link alone, checked here and again by dummyPlane, which only ever opens or shows a thread for it. It leaves T3's own `t3code://` links to T3 Code.

Unofficial: not made by, affiliated with or endorsed by T3 Tools.
