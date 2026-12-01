import type { DirectorVisualTransform } from '@/shared/contracts/director-visual';

import type { DirectorLut } from './director-lut';

/** Original WebGL implementation. RGB cube packed into green rows / blue tiles. */
export function createDirectorLutRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', {
    alpha: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) throw new Error('WebGL unavailable');
  const shaders: WebGLShader[] = [];
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error('Filter shader failed');
    shaders.push(shader);
    return shader;
  };
  const program = gl.createProgram()!;
  gl.attachShader(
    program,
    compile(
      gl.VERTEX_SHADER,
      `attribute vec2 point; varying vec2 coord; void main(){coord=(point+1.0)*0.5;gl_Position=vec4(point,0.0,1.0);}`
    )
  );
  gl.attachShader(
    program,
    compile(
      gl.FRAGMENT_SHADER,
      `precision highp float;
    uniform sampler2D frame; uniform sampler2D table; uniform float edge; uniform float strength; varying vec2 coord;
    vec3 lookup(vec3 color){
      vec3 cell=clamp(color,0.0,1.0)*(edge-1.0);
      float low=floor(cell.z); float high=min(low+1.0,edge-1.0);
      vec2 first=vec2((low*edge+cell.x+0.5)/(edge*edge),(cell.y+0.5)/edge);
      vec2 second=vec2((high*edge+cell.x+0.5)/(edge*edge),(cell.y+0.5)/edge);
      return mix(texture2D(table,first).rgb,texture2D(table,second).rgb,fract(cell.z));
    }
    void main(){vec4 pixel=texture2D(frame,coord);gl_FragColor=vec4(mix(pixel.rgb,lookup(pixel.rgb),strength),pixel.a);}`
    )
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error('Filter program failed');
  gl.useProgram(program);
  const buffer = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW
  );
  const point = gl.getAttribLocation(program, 'point');
  gl.enableVertexAttribArray(point);
  gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
  const textures: WebGLTexture[] = [];
  const texture = () => {
    const t = gl.createTexture()!;
    textures.push(t);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const input = texture(),
    stages = [texture(), texture()];
  const framebuffers = [gl.createFramebuffer()!, gl.createFramebuffer()!];
  const tables = new Map<DirectorLut, WebGLTexture>();
  gl.uniform1i(gl.getUniformLocation(program, 'frame'), 0);
  gl.uniform1i(gl.getUniformLocation(program, 'table'), 1);
  const edge = gl.getUniformLocation(program, 'edge'),
    strength = gl.getUniformLocation(program, 'strength');
  const composition = document.createElement('canvas');
  const ctx = composition.getContext('2d')!;
  let allocated = false;
  return {
    draw(
      source: HTMLVideoElement | HTMLImageElement | null,
      filters: { lut: DirectorLut; intensity: number }[],
      output: { width: number; height: number; visual: DirectorVisualTransform }
    ) {
      const w =
        source instanceof HTMLVideoElement
          ? source.videoWidth
          : (source?.naturalWidth ?? 1);
      const h =
        source instanceof HTMLVideoElement
          ? source.videoHeight
          : (source?.naturalHeight ?? 1);
      if (!w || !h || !filters.length) return;
      const width = Math.max(2, Math.round(output.width)),
        height = Math.max(2, Math.round(output.height));
      if (composition.width !== width || composition.height !== height) {
        composition.width = width;
        composition.height = height;
      }
      ctx.fillStyle = 'black';
      ctx.fillRect(0, 0, width, height);
      ctx.save();
      ctx.translate(
        (width * output.visual.x) / 100,
        (height * output.visual.y) / 100
      );
      ctx.rotate((output.visual.rotation * Math.PI) / 180);
      ctx.scale(output.visual.width / 100, output.visual.width / 100);
      ctx.fillRect(-width / 2, -height / 2, width, height);
      const fit = Math.min(width / w, height / h);
      if (source)
        ctx.drawImage(source, (-w * fit) / 2, (-h * fit) / 2, w * fit, h * fit);
      ctx.restore();
      if (!allocated || canvas.width !== width || canvas.height !== height) {
        allocated = true;
        canvas.width = width;
        canvas.height = height;
        for (const t of stages) {
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            width,
            height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            null
          );
        }
      }
      gl.viewport(0, 0, width, height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, input);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        composition
      );
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      let previous = input;
      filters.forEach(({ lut, intensity }, i) => {
        gl.activeTexture(gl.TEXTURE1);
        let table = tables.get(lut);
        if (!table) {
          table = texture();
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGB,
            lut.size * lut.size,
            lut.size,
            0,
            gl.RGB,
            gl.UNSIGNED_BYTE,
            lut.pixels
          );
          tables.set(lut, table);
        } else gl.bindTexture(gl.TEXTURE_2D, table);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, previous);
        gl.uniform1f(edge, lut.size);
        gl.uniform1f(strength, intensity);
        if (i === filters.length - 1) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        else {
          gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[i % 2]);
          gl.framebufferTexture2D(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.TEXTURE_2D,
            stages[i % 2],
            0
          );
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        previous = stages[i % 2];
      });
    },
    dispose() {
      textures.forEach((t) => gl.deleteTexture(t));
      framebuffers.forEach((f) => gl.deleteFramebuffer(f));
      shaders.forEach((s) => gl.deleteShader(s));
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}
