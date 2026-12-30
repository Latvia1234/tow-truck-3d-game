import * as THREE from 'three';

type Disposable = { dispose: () => void };

/**
 * Tracks Three.js geometries, materials, textures, and render targets
 * for strict cleanup to prevent iOS WKWebView GPU-process OOM crashes.
 */
export class ResourceTracker {
  private readonly resources = new Set<Disposable>();

  public track<T>(resource: T): T {
    if (!resource) return resource;

    if (Array.isArray(resource)) {
      for (const item of resource) {
        this.track(item);
      }
      return resource;
    }

    if (resource instanceof THREE.Object3D) {
      const meshLike = resource as THREE.Object3D & {
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[];
      };
      if (meshLike.geometry) this.track(meshLike.geometry);
      if (meshLike.material) this.track(meshLike.material);
      for (const child of resource.children) {
        this.track(child);
      }
      return resource;
    }

    if (resource instanceof THREE.Material) {
      this.resources.add(resource);
      for (const value of Object.values(resource)) {
        if (value instanceof THREE.Texture) {
          this.resources.add(value);
        }
      }
      if (resource instanceof THREE.ShaderMaterial && resource.uniforms) {
        for (const uniform of Object.values(resource.uniforms)) {
          if (!uniform) continue;
          const val = uniform.value;
          if (val instanceof THREE.Texture) {
            this.resources.add(val);
          } else if (Array.isArray(val)) {
            for (const entry of val) {
              if (entry instanceof THREE.Texture) {
                this.resources.add(entry);
              }
            }
          }
        }
      }
      return resource;
    }

    if (
      typeof resource === 'object' &&
      'dispose' in resource &&
      typeof (resource as { dispose: unknown }).dispose === 'function'
    ) {
      this.resources.add(resource as unknown as Disposable);
    }

    return resource;
  }

  public dispose(): void {
    for (const resource of this.resources) {
      resource.dispose();
    }
    this.resources.clear();
  }
}
