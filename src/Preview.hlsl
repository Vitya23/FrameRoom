// Scale straight from the approved capture SRV. One write per preview pixel,
// including black bars, no intermediate desktop-size RGBA copy.
Texture2D<float4> source : register(t0);
SamplerState bilinear : register(s0);
RWTexture2D<float4> preview : register(u0);
cbuffer Size : register(b0) {
    uint2 extent;
    float2 crop;
    uint rotation;
    float2 fit;
    uint unused;
};
[numthreads(8,8,1)]
void draw(uint3 id : SV_DispatchThreadID){
    if(any(id.xy>=extent))return;
    float2 uv=((float2(id.xy)+.5)/float2(extent)-.5)*fit+.5;
    float3 rgb=0;
    if(all(uv>=0)&&all(uv<=1)){
        if(rotation==2)uv=float2(uv.y,1-uv.x);
        else if(rotation==3)uv=1-uv;
        else if(rotation==4)uv=float2(1-uv.y,uv.x);
        rgb=source.SampleLevel(bilinear,uv*crop,0).rgb;
    }
    preview[id.xy]=float4(rgb,1);
}
