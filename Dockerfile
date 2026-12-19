# =============================================================================
# Virtual Machines (codename Kympton) container image: Node.js, QEMU and the
# noVNC viewer. Run it with the host's network and /dev/kvm.
# =============================================================================
# Small official Node.js image (Alpine Linux).
FROM node:22-alpine
# QEMU: the emulator (PC hardware), qemu-img for disks, and virtio graphics.
RUN apk add --no-cache qemu-system-x86_64 qemu-img qemu-hw-display-virtio-vga
# Run the app from /app.
WORKDIR /app
# Copy the application code (see .dockerignore for what's left out).
COPY app/ /app/
# The noVNC viewer (MPL-2.0) that shows machines' screens in the browser.
RUN wget -qO- https://github.com/novnc/noVNC/archive/refs/tags/v1.7.0.tar.gz | tar xz -C /tmp \
 && mkdir -p /app/public/novnc \
 && cp -r /tmp/noVNC-1.7.0/core /tmp/noVNC-1.7.0/vendor /tmp/noVNC-1.7.0/LICENSE.txt /app/public/novnc/ \
 && rm -rf /tmp/noVNC-1.7.0
# The list of machines and sign-ins; the machines' disks and the ISO files.
RUN mkdir -p /data /vms
# 8095: the pages and the screens.
EXPOSE 8095
# Ask the app whether it's healthy every 30 seconds.
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8095/health || exit 1
# Start the server (it starts the machines itself, and shuts them down when stopped).
CMD ["node", "server.js"]
