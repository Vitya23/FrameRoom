// Packed frames for the optional HEVC encoder. The native capture path
// already produces NV12 and never needs this conversion.
#include <cstdint>
#include <cstring>
#include <initializer_list>
#include <emmintrin.h>

namespace {
using Byte = unsigned char;

inline __m128i load16(const Byte* p) {
    return _mm_loadu_si128(reinterpret_cast<const __m128i*>(p));
}

inline void store8(Byte* p, __m128i v) {
    _mm_storel_epi64(reinterpret_cast<__m128i*>(p), v);
}

void interleave(const Byte* src, Byte* dst, int pixels) {
    // I420 is already limited-range YUV. Preserve its samples exactly.
    std::memcpy(dst, src, pixels);
    const Byte* u = src + pixels;
    const Byte* v = u + pixels / 4;
    Byte* uv = dst + pixels;
    int i = 0;
    for (; i + 16 <= pixels / 4; i += 16) {
        auto a = load16(u + i), b = load16(v + i);
        _mm_storeu_si128(reinterpret_cast<__m128i*>(uv + 2*i), _mm_unpacklo_epi8(a,b));
        _mm_storeu_si128(reinterpret_cast<__m128i*>(uv + 2*i + 16), _mm_unpackhi_epi8(a,b));
    }
    for (; i < pixels / 4; ++i) {
        uv[2*i] = u[i];
        uv[2*i+1] = v[i];
    }
}

// Limited BT.709, matching Scale.hlsl. Coefficients use 15 fractional bits.
// Sum four RGB samples before rounding each 2x2 chroma cell. The RGBX
// alpha byte is ignored by giving it a zero multiplier.
constexpr int yr=5983, yg=20127, yb=2032, yBias=(16<<15)+(1<<14);
constexpr int ur=-3298, ug=-11094, ub=14392;
constexpr int vr=14392, vg=-13072, vb=-1320, uvBias=(128<<17)+(1<<16);

struct Four {
    __m128i rb, ga;
    explicit Four(const Byte* p) {
        auto x = load16(p);
        rb = _mm_and_si128(x, _mm_set1_epi16(255));
        ga = _mm_srli_epi16(x, 8);
    }
};

template<bool bgra, int r, int g, int b>
inline __m128i dot(__m128i rb, __m128i ga) {
    constexpr int c0 = bgra ? b : r, c2 = bgra ? r : b;
    auto coeff = _mm_setr_epi16(c0,c2,c0,c2,c0,c2,c0,c2);
    return _mm_add_epi32(_mm_madd_epi16(rb,coeff),
                         _mm_madd_epi16(ga,_mm_setr_epi16(g,0,g,0,g,0,g,0)));
}

template<bool bgra>
inline __m128i luma(const Four& a) {
    auto y = dot<bgra,yr,yg,yb>(a.rb,a.ga);
    return _mm_srli_epi32(_mm_add_epi32(y,_mm_set1_epi32(yBias)),15);
}

// Sum neighbouring pixel pairs in each row after adding the rows vertically.
// Each 32-bit lane holds two independent colour channels in 16-bit lanes.
inline __m128i pairs(__m128i left, __m128i right) {
    __m128 l = _mm_castsi128_ps(left), r = _mm_castsi128_ps(right);
    auto even = _mm_shuffle_ps(l,r,_MM_SHUFFLE(2,0,2,0));
    auto odd = _mm_shuffle_ps(l,r,_MM_SHUFFLE(3,1,3,1));
    return _mm_add_epi16(_mm_castps_si128(even),_mm_castps_si128(odd));
}

template<bool bgra>
void convert(const Byte* src, Byte* dst, int width, int height) {
    Byte* uv = dst + width*height;
    const int stride = 4*width;
    for (int row=0; row<height; row+=2, src+=2*stride, dst+=2*width, uv+=width) {
        int x=0;
        for (; x+8<=width; x+=8) {
            const Byte* p = src + 4*x;
            Four a(p), b(p+16), c(p+stride), d(p+stride+16);
            auto top = _mm_packs_epi32(luma<bgra>(a),luma<bgra>(b));
            auto bottom = _mm_packs_epi32(luma<bgra>(c),luma<bgra>(d));
            auto y = _mm_packus_epi16(top,bottom);
            store8(dst+x,y);
            store8(dst+width+x,_mm_srli_si128(y,8));
            auto rb = pairs(_mm_add_epi16(a.rb,c.rb), _mm_add_epi16(b.rb,d.rb));
            auto ga = pairs(_mm_add_epi16(a.ga,c.ga), _mm_add_epi16(b.ga,d.ga));
            auto bias = _mm_set1_epi32(uvBias);
            auto u = _mm_srli_epi32(_mm_add_epi32(dot<bgra,ur,ug,ub>(rb,ga),bias),17);
            auto v = _mm_srli_epi32(_mm_add_epi32(dot<bgra,vr,vg,vb>(rb,ga),bias),17);
            auto planar = _mm_packs_epi32(u,v);
            auto both = _mm_packus_epi16(planar,planar);
            store8(uv+x,_mm_unpacklo_epi8(both,_mm_srli_si128(both,4)));
        }
        // Crops need only be even. Never issue a 16-byte read past a row.
        for (; x<width; x+=2) {
            int r=0,g=0,b=0;
            for (int i : {x, x+1, width+x, width+x+1}) {
                const Byte* p = src+4*i;
                const int red=p[bgra?2:0], green=p[1], blue=p[bgra?0:2];
                dst[i] = static_cast<Byte>((yr*red+yg*green+yb*blue+yBias)>>15);
                r+=red; g+=green; b+=blue;
            }
            uv[x]   = static_cast<Byte>((ur*r+ug*g+ub*b+uvBias)>>17);
            uv[x+1] = static_cast<Byte>((vr*r+vg*g+vb*b+uvBias)>>17);
        }
    }
}
} // namespace

// Buffers must be contiguous, disjoint, and sized by the caller. NV12 output
// and I420 input use w*h*3/2 bytes. RGBX and BGRX input use w*h*4 bytes.
extern "C" __declspec(dllexport) int __stdcall HevcConvert(
    const unsigned char* src, unsigned char* dst, int width, int height, int format) {
    if (!src || !dst || width<2 || height<2 || width>2560 || height>2560 ||
        (width>1440 && height>1440) || ((width|height)&1) || format<1 || format>3) return 0;
    const int pixels=width*height;
    const std::uintptr_t s=reinterpret_cast<std::uintptr_t>(src), d=reinterpret_cast<std::uintptr_t>(dst);
    const std::uintptr_t outSize=pixels*3/2, inSize=format==1 ? outSize : pixels*4;
    if (s<=d ? d-s<inSize : s-d<outSize) return 0;
    if (format==1) interleave(src,dst,pixels);
    else if (format==2) convert<true>(src,dst,width,height);
    else convert<false>(src,dst,width,height);
    return 1;
}
