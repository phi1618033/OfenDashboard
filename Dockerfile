# --- Stage 1: Build Dependencies ---
# Use a full Node.js image to build our dependencies
FROM node:20-alpine AS builder

# Set the working directory
WORKDIR /app

# Copy package.json and package-lock.json
COPY package.json package-lock.json ./

# Install *only* production dependencies
# 'npm ci' is faster and safer for CI/Docker builds
RUN npm ci --omit=dev

# --- Stage 2: Create Final Production Image ---
# Use a minimal 'slim' image for a smaller footprint
FROM node:20-slim

# Set the working directory
WORKDIR /app

# Copy dependencies from the 'builder' stage
COPY --from=builder /app/node_modules ./node_modules

# Copy the application code
# We only copy the files we know we need
COPY index.js index.html ./

# --- Security Best Practice ---
# Create a non-root user and group to run the app
RUN addgroup --system nodejs && adduser --system --ingroup nodejs nodejs
# Switch to the non-root user
USER nodejs

# Expose the port your application runs on
# (Matches the 'process.env.PORT || 3000' in your script)
EXPOSE 3000

# The command to run your application
CMD ["node", "index.js"]