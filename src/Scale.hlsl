// Each thread emits 4x2 pixels of limited-range BT.709 NV12.
Texture2D<float4> image : register(t0);
SamplerState bilinear : register(s0);
RWBuffer<uint> outputData : register(u0);
cbuffer Size : register(b0) { uint width, height; float2 scale; uint rotation; };
uint pack4(float4 a) {
    uint4 p=(uint4)round(clamp(a,0,255));
    return p.x|(p.y<<8)|(p.z<<16)|(p.w<<24);
}
[numthreads(8,8,1)]
void convert(uint3 id : SV_DispatchThreadID) {
    if(id.x>=width/4 || id.y>=height/2) return;
    float3 sum[2]={float3(0,0,0),float3(0,0,0)};
    uint pitch=width/4;
    [unroll] for(uint row=0;row<2;++row) {
        float4 y;
        [unroll] for(uint col=0;col<4;++col) {
            float2 uv=(float2(id.x*4+col,id.y*2+row)+.5)*scale;
            if(rotation==2)uv=float2(uv.y,1-uv.x);
            else if(rotation==3)uv=1-uv;
            else if(rotation==4)uv=float2(1-uv.y,uv.x);
            float3 rgb=image.SampleLevel(bilinear,uv,0).rgb;
            sum[col/2]+=rgb;
            y[col]=16+219*dot(rgb,float3(.2126,.7152,.0722));
        }
        outputData[(id.y*2+row)*pitch+id.x]=pack4(y);
    }
    float3 u=56*float3(-.11457,-.38543,.5),v=56*float3(.5,-.45415,-.04585);
    outputData[(height+id.y)*pitch+id.x]=pack4(128+float4(dot(sum[0],u),dot(sum[0],v),dot(sum[1],u),dot(sum[1],v)));
}
